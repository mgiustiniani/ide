import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeDesktopApplication } from "../support/native-desktop-application.js";
import { NativeEditorSurface } from "../support/native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "../support/native-scenario-environment.js";
import { pasteNativeText } from "../support/native-text-input.js";
import type { StoryWorld } from "../support/world.js";

const file = "src/main/kotlin/fixture/Greeter.kt";
const remote = "src/main/kotlin/fixture/Remote.kt";
const remoteSource = 'package fixture\ninternal fun other(): String = "from another Kotlin file"\n';
const source = `package fixture
object Greeter {
    @JvmStatic fun message(): String = suffix()
    private fun suffix(): String = "from Kotlin"
    fun remoteMessage(): String = other()
}
`;
const mixedSource = source.replace("= suffix()", "= JavaValue.source() + suffix()");
const reciprocalSource = source.replace("= suffix()", "= Caller.bridge() + suffix()");
const scriptFile = "Navigation.kts";
const scriptSource = `fun initialValue(): Int = 41
val result = /* 😀 */ initialValue()
`;
const implementationSource = "\ninterface OldContract\nclass OldImplementation : OldContract\n";
const oldCallee = 'fun oldLeaf(): String = "old"';
const oldCall = "fun oldCaller(): String = oldRoot()";
const callHierarchySource = `\n${oldCallee}\nfun oldRoot(): String = oldLeaf()\n${oldCall}\n`;
const inferredNavigationSource = "val definitionProbe = OldImplementation()\nval copiedProbe = /* 😀 */ definitionProbe\n";
const javaFile = "src/main/java/fixture/JavaValue.java";
const javaSource = 'package fixture; public final class JavaValue { public static String source() { return "Java"; } }\n';
const javaCaller = "src/main/java/fixture/Caller.java";
const javaCallerSource = "package fixture; public final class Caller { public String fromKotlin() { return Greeter.message(); } }\n";
const reciprocalJavaCaller = javaCallerSource.replace("public String fromKotlin()", 'static String bridge() { return "java"; } public String fromKotlin()');
const pom = `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>fixture</groupId><artifactId>kotlin-editor</artifactId><version>1</version>
  <properties><maven.compiler.release>21</maven.compiler.release></properties>
  <build><plugins><plugin><groupId>org.jetbrains.kotlin</groupId>
    <artifactId>kotlin-maven-plugin</artifactId><version>2.0.21</version>
    <configuration><jvmTarget>21</jvmTarget><jdkToolchain><version>21</version></jdkToolchain></configuration>
  </plugin></plugins></build>
</project>
`;
const productionKotlinFile = "app/src/main/kotlin/fixture/MainValues.kt";
const testKotlinFile = "app/src/test/kotlin/fixture/FriendTest.kt";
const testTemplateSource = "package fixture\n\ntest\n";
const importPreambles = [
  {
    path: "app/src/main/kotlin/fixture/LicensedImport.kt",
    eol: "\r\n",
    header: ["/* License /* nested */ 😀 */", "", "package fixture"],
    insertLine: 3,
    body: "fun licensedDate() = /* 😀 */ java.time.LocalDate.EPOCH",
  },
  {
    path: "app/src/test/kotlin/fixture/DefaultImport.kt",
    eol: "\n",
    header: ['@file:[Suppress("""', "package fake", "import java.util.UUID", '""") JvmName("HeaderDefault")]'],
    insertLine: 5,
    body: "fun defaultDate() = /* 😀 */ java.time.LocalDate.EPOCH",
  },
] as const;
const organizePreambles = importPreambles.map(({ path, eol, header }, index) => {
  const name = index === 0 ? "licensed" : "default";
  const preamble = header.map(line => line.replace('JvmName("HeaderDefault")', 'JvmName("OrganizedDefault")'));
  const savedImports = [...preamble, "", "import java.time.Instant as Clock", ""];
  const body = [
    `fun ${name}Instant() = /* 😀 */ Clock.EPOCH`,
    `val ${name}ImportText = """`,
    "import java.time.Duration",
    '"""',
    "",
  ];
  const draftBody = body.map(line => line.replace("Clock.EPOCH", "Clock.ofEpochSecond(1)"));
  return {
    path: path.replace("Import.kt", "Organize.kt"),
    saved: [...savedImports, ...body].join(eol),
    draft: [
      ...preamble, "", "import java.time.Duration", "import java.time.Instant as Clock", "",
      ...draftBody,
    ].join(eol),
    expected: [...savedImports, ...draftBody].join(eol),
  };
});
const pointerCaller = 'fun pointerProbe(): String = /* 😀 */ pointerTarget("value")';
const pointerTarget = "fun /* 😀 */ pointerTarget(text: String): String = text";
const pointerDeclarations = remoteSource + "\nfun pointerTarget(value: Int): Int = value\n" + pointerTarget + "\n";
const mavenTestSources: Record<string, string> = {
  "pom.xml": `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>ide.mixed</groupId><artifactId>mixed-jvm</artifactId><version>1.0</version>
  <packaging>pom</packaging>
  <modules><module>app</module></modules>
</project>
`,
  "app/pom.xml": `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <parent><groupId>ide.mixed</groupId><artifactId>mixed-jvm</artifactId><version>1.0</version></parent>
  <artifactId>app</artifactId>
  <properties>
    <maven.compiler.release>21</maven.compiler.release>
    <kotlin.version>2.0.21</kotlin.version>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency><groupId>org.jetbrains.kotlin</groupId><artifactId>kotlin-stdlib</artifactId><version>\${kotlin.version}</version></dependency>
  </dependencies>
  <build><plugins>
    <plugin>
      <groupId>org.jetbrains.kotlin</groupId><artifactId>kotlin-maven-plugin</artifactId><version>\${kotlin.version}</version>
      <executions><execution><id>kotlin-compile</id><phase>process-sources</phase><goals><goal>compile</goal></goals></execution><execution><id>kotlin-test-compile</id><phase>process-test-sources</phase><goals><goal>test-compile</goal></goals><configuration><sourceDirs><sourceDir>\${project.basedir}/src/test/kotlin</sourceDir><sourceDir>\${project.basedir}/src/test/java</sourceDir></sourceDirs></configuration></execution></executions>
      <configuration><jvmTarget>21</jvmTarget><sourceDirs><sourceDir>\${project.basedir}/src/main/kotlin</sourceDir><sourceDir>\${project.basedir}/src/main/java</sourceDir></sourceDirs></configuration>
    </plugin>
    <plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-compiler-plugin</artifactId><version>3.14.1</version></plugin>
  </plugins></build>
</project>
`,
  "app/src/main/java/fixture/MainJava.java": `package fixture; public final class MainJava { public static int base() { return 39; } }
`,
  [productionKotlinFile]: `package fixture
internal class /* 😀 */ MainValues { internal fun /* 😀 */ offset(): Int = 1; internal fun offset(text: String): Int = text.length }
internal val /* 😀 */ mainBias: Int = 2
fun fromJava(): Int = MainJava.base()
fun mainUse(): Int = MainValues().offset() + mainBias
`,
  [testKotlinFile]: `package fixture
fun ownTestHelper(): Int = /* 😀 */ MainValues().offset() + mainBias
fun testValue(): Int = /* 😀 */ ownTestHelper() + fromJava()
internal fun passthrough(value: /* 😀 */ MainValues): MainValues = value
fun otherOverload(): Int = MainValues().offset("peer")
object Peer { fun offset(): Int = 9; val mainBias: Int = 8 }
fun peerUse(): Int = Peer.offset() + Peer.mainBias
internal val makeFriend: () -> MainValues = /* 😀 */ ::MainValues
internal val friendMethod: () -> Int = MainValues()::offset
internal val friendOtherMethod: (String) -> Int = MainValues()::offset
internal val friendProperty: () -> Int = ::mainBias
`,
};
const gradleBuildPath = "build.gradle";
const projectContextTrace = "java-project-context-snapshot-trace.jsonl";
async function readKotlinProjectTrace(lease: NativeScenarioEnvironmentLease) {
  const text = await readFile(path.join(lease.runnerArtifactPath, projectContextTrace), "utf8");
  return text.split("\n").slice(0, -1).filter(Boolean).map(line => JSON.parse(line) as {
    event: string;
    details: {
      requestId?: string | number;
      status?: string;
      observedSnapshotHash?: string;
      gradleEvaluationRequested?: boolean;
      gradleReceiptPresent?: boolean;
      method?: string;
      params?: {
        kind?: string;
        direction?: string;
        requestId?: string;
        expectedDocumentSha256?: string;
        sourceAuthority?: { kind?: string };
      };
      semanticRequestId?: string;
      notificationWritten?: boolean;
      response?: { error?: { code?: number }; result?: { status?: string; requestId?: string } };
    };
  });
}
const gradleProperties = "org.gradle.daemon=false\norg.gradle.workers.max=2\norg.gradle.java.installations.auto-download=false\n";
const gradleBuildDraft = "// changed without altering the Kotlin source set\n";
const outlineCompanionDraft = remoteSource + "\nfun previewValue(): Int = Caller.draftOutlineNumber()\n";
const javaOutlineDraft = reciprocalJavaCaller.replace("static String bridge()",
  "static int draftOutlineNumber() { return 42; } static String bridge()");
const enumOutlineName = "currentThreadState";
const getterOutlineName = "outlineThreadState";
const getterJvmName = "readOutlineState";
const enumOutlineSource =
  `\nfun /* 😀 */ ${enumOutlineName}(): Thread.State = Thread.State.NEW\n` +
  `@get:kotlin.jvm.JvmName("${getterJvmName}")\n` +
  `val /* 😀 */ ${getterOutlineName}: Thread.State get() = ${enumOutlineName}()\n` +
  `fun /* 😀 */ ${getterJvmName}(value: Int): Int = value\n`;

function kotlinOutlineDraft(saved: string, moved = false) {
  const name = moved ? "movedOutline" : "draftOutline";
  return {
    name,
    text: saved + (moved ? "\n\n" : "\n") + `fun /* 😀 */ ${name}(): Int = previewValue()\n`,
  };
}
const sessions = new WeakMap<StoryWorld, {
  app: NativeDesktopApplication;
  lease: NativeScenarioEnvironmentLease;
  projectPath: string;
  kotlin: string;
  buildTool: "gradle" | "maven";
  failingLauncherDirectory?: string;
}>();

function session(world: StoryWorld) {
  const current = sessions.get(world);
  assert(current, "The Kotlin editor scenario has no native session");
  return current;
}

const compilerVariable = "IDE_KOTLIN_DEFINITION_COMPILER_JAR";
const classpathVariable = "IDE_KOTLIN_DEFINITION_COMPILER_CLASSPATH";
const localCompilerGradleHome = "compiler gradle home";
const sharedCompilerGradleCache = "compiler gradle shared cache";

async function prepare(world: StoryWorld, {
  compiledJava = false, withoutEnvironmentCompiler = false, projectPath = "",
  gradleRepository, reciprocal = false, kotlinSuffix = "", testBuildState, standaloneScript, testTemplate,
  remoteText = remoteSource, additionalSources = {}, discoverRuntimeFromPath = false, daemonWithoutCli = false,
  failingCli = false,
}: { compiledJava?: boolean; withoutEnvironmentCompiler?: boolean; projectPath?: string;
  gradleRepository?: string; reciprocal?: boolean; kotlinSuffix?: string; testBuildState?: "cold" | "warm"; standaloneScript?: string;
  testTemplate?: boolean; remoteText?: string; additionalSources?: Record<string, string>;
  discoverRuntimeFromPath?: boolean; daemonWithoutCli?: boolean; failingCli?: boolean } = {}) {
  assert.equal(world.targetProfile.driver, "tauri-webdriver");
  assert.equal(world.targetEvidence?.packagedApplication, true);
  assert(matchesNativeArtifactEvidence(world.targetEvidence));
  const sdk = process.env.IDE_KOTLIN_STRUCTURE_TEST_JDK;
  const daemon = process.env.IDE_REAL_REFACTORKIT_DAEMON;
  assert(sdk && daemon, "Configure the full JDK 21 and the packaged RefactorKit daemon");
  const lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001");
  const app = new NativeDesktopApplication();
  const kotlin = standaloneScript ?? (testBuildState
    ? testTemplate ? testTemplateSource : mavenTestSources[testKotlinFile]!
    : (reciprocal ? reciprocalSource : compiledJava ? mixedSource : source) + kotlinSuffix);
  sessions.set(world, { app, lease, projectPath, kotlin, buildTool: gradleRepository ? "gradle" : "maven" });
  const root = path.join(lease.paths.workspace, projectPath);
  if (standaloneScript) {
    await writeFile(path.join(root, scriptFile), kotlin);
  } else if (testBuildState) {
    const sources = { ...testUsageProjectFiles(gradleRepository), ...additionalSources };
    if (testTemplate) {
      sources[testKotlinFile] = kotlin;
      if (gradleRepository) {
        const frameworkRepository = process.env.IDE_JAVA_CONTEXT_MAVEN_REPOSITORY;
        assert(frameworkRepository && path.isAbsolute(frameworkRepository), "Configure the offline test framework repository");
        const repository = pathToFileURL(frameworkRepository).href.replaceAll("'", "%27");
        sources["app/build.gradle"] += `
repositories {
    maven { url = uri('${repository}'); content { includeGroup('junit'); includeGroup('org.hamcrest') } }
}
dependencies { testImplementation 'junit:junit:4.13.2' }
kotlin { sourceSets.named('test') { kotlin.srcDir('src/test/kotlin/fixture') } }
`;
      } else {
        sources["app/pom.xml"] = sources["app/pom.xml"]!.replace("</dependencies>",
          "<dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.11.2</version><scope>test</scope></dependency></dependencies>");
      }
    }
    for (const [filePath, content] of Object.entries(sources)) {
      const target = path.join(root, filePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    if (testBuildState === "warm") await compileKotlinTestProject(root, sdk, gradleRepository);
  } else {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), kotlin);
    await writeFile(path.join(root, remote), remoteText);
    if (gradleRepository) {
      const repository = pathToFileURL(gradleRepository).href.replaceAll("'", "%27");
      await writeFile(path.join(root, "settings.gradle"), gradleSettings(repository));
      await writeFile(path.join(root, gradleBuildPath), gradleBuild(repository));
      await writeFile(path.join(root, "gradle.properties"), gradleProperties);
    } else {
      await writeFile(path.join(root, "pom.xml"), pom);
    }
    await mkdir(path.dirname(path.join(root, javaCaller)), { recursive: true });
    await writeFile(path.join(root, javaCaller), reciprocal ? reciprocalJavaCaller : javaCallerSource);
    if (projectPath) {
      const unrelated = path.join(lease.paths.workspace, remote);
      await mkdir(path.dirname(unrelated), { recursive: true });
      await writeFile(unrelated, unrelatedSource);
    }
    if (compiledJava) {
      const java = path.join(root, javaFile);
      const classes = path.join(root, "target/classes");
      await mkdir(classes, { recursive: true });
      await writeFile(java, javaSource);
      await promisify(execFile)(path.join(sdk, "bin", "javac"), ["--release", "21", "-d", classes, java]);
    }
  }
  const compiler = process.env[compilerVariable];
  const classpath = process.env[classpathVariable];
  if (withoutEnvironmentCompiler) {
    assert(compiler && classpath, "Configure the compiler files for the Settings acceptance scenario");
    delete process.env[compilerVariable];
    delete process.env[classpathVariable];
  }
  let isolatedLauncherPath: string | undefined;
  if (daemonWithoutCli || failingCli) {
    assert(!discoverRuntimeFromPath);
    const candidates = (process.env.PATH ?? "").split(path.delimiter).filter(directory => path.isAbsolute(directory));
    const withNoLauncher = await Promise.all(candidates.map(async (directory) => {
      try {
        await access(path.join(directory, "refactorkit"));
        return undefined;
      } catch {
        return directory;
      }
    }));
    const isolatedDirectories = withNoLauncher.filter(Boolean);
    assert(isolatedDirectories.length > 0, "Keep the platform tools on PATH while isolating RefactorKit CLI discovery");
    await assert.rejects(access(path.join(lease.paths.home, ".local/share/refactorkit/bin/refactorkit")), { code: "ENOENT" });
    if (failingCli) {
      const fixture = path.join(lease.paths.root, "cli-launcher");
      await mkdir(fixture);
      await writeFile(path.join(fixture, "refactorkit"), [
        "#!/bin/sh",
        'if [ "$1" = --version ]; then',
        '  touch "${0%/*}/version-probed"',
        "  printf '%s\\n' 'RefactorKit 0.8.0 (API 0.2)' >&2",
        "  exit 23",
        "fi",
        'touch "${0%/*}/unexpected-cli-probe"',
        "exit 1",
        "",
      ].join("\n"), { mode: 0o700 });
      session(world).failingLauncherDirectory = fixture;
      isolatedDirectories.unshift(fixture);
    }
    isolatedLauncherPath = isolatedDirectories.join(path.delimiter);
  }
  try {
    await app.launch({ IDE_JAVA_HOME: sdk, JAVA_HOME: sdk,
      ...(isolatedLauncherPath ? { PATH: isolatedLauncherPath } : {}),
      ...(discoverRuntimeFromPath
        ? { PATH: [path.dirname(daemon), process.env.PATH].join(path.delimiter) }
        : { IDE_REFACTORKIT_DAEMON: daemon, IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1" }),
      ...(testTemplate ? { [compilerVariable]: "", [classpathVariable]: "" } : {}),
      ...(standaloneScript ? { IDE_JAVA_EDITOR_TRACE: "1" } : {}),
      ...(withoutEnvironmentCompiler && !gradleRepository ? {
        GRADLE_USER_HOME: path.join(lease.paths.root, localCompilerGradleHome),
        GRADLE_RO_DEP_CACHE: path.join(lease.paths.root, sharedCompilerGradleCache),
      } : {}),
      ...(reciprocal || process.env.IDE_JAVA_CONTEXT_TRACE === "1" ? {
        IDE_JAVA_CONTEXT_TRACE: "1",
        IDE_JAVA_CONTEXT_TRACE_PATH: path.join(lease.runnerArtifactPath, projectContextTrace),
      } : {}),
    });
  } finally {
    if (withoutEnvironmentCompiler && compiler && classpath) {
      process.env[compilerVariable] = compiler;
      process.env[classpathVariable] = classpath;
    }
  }
  await app.waitForFileExplorer();
  const browser = app.browser();
  await browser.$('[role="tab"][aria-label="Project"]').click();
  const jdkField = browser.$('section[aria-label="Java project context"] input[placeholder="Full JDK directory"]');
  await jdkField.waitForDisplayed();
  await jdkField.setValue(sdk);
  if (projectPath) await browser.$("#java-project-directory").setValue(projectPath);
  if ((testBuildState || reciprocal) && !gradleRepository) {
    const repository = process.env.IDE_JAVA_CONTEXT_MAVEN_REPOSITORY;
    assert(repository && path.isAbsolute(repository), "Configure the offline Maven repository");
    const settings = browser.$(".//details[summary='Maven settings']");
    if ((await settings.getAttribute("open")) === null) await settings.$("summary").click();
    const field = settings.$("#java-maven-repository");
    await field.waitForDisplayed();
    await field.setValue(repository);
  }
  await browser.$('[role="tab"][aria-label="Files"]').click();
  const editorFile = path.posix.join(projectPath, standaloneScript ? scriptFile : testBuildState ? testKotlinFile : file);
  const parts = editorFile.split("/").slice(0, -1);
  const surface = new NativeEditorSurface(app);
  for (const [index] of parts.entries()) {
    const directory = parts.slice(0, index + 1).join("/");
    await surface.activateTreeItem(directory, "aria-expanded");
  }
  await surface.open(editorFile, kotlin);
}

function gradleSettings(repository: string) {
  return `pluginManagement { repositories { maven { url = uri('${repository}') } } }\nrootProject.name = 'kotlin-editor'\n`;
}

function gradleBuild(repository: string) {
  return `plugins { id 'org.jetbrains.kotlin.jvm' version '2.0.21' }\nrepositories { maven { url = uri('${repository}') } }\nkotlin { jvmToolchain(21) }\n`;
}

function testUsageProjectFiles(gradleRepository?: string): Record<string, string> {
  if (!gradleRepository) return mavenTestSources;
  const repository = pathToFileURL(gradleRepository).href.replaceAll("'", "%27");
  const sourceFiles = Object.fromEntries(Object.entries(mavenTestSources).filter(([filePath]) => filePath.endsWith(".kt") || filePath.endsWith(".java")));
  return {
    ...sourceFiles,
    "settings.gradle": gradleSettings(repository) + "include('app')\n",
    "app/build.gradle": gradleBuild(repository),
    "gradle.properties": gradleProperties,
  };
}

async function compileKotlinTestProject(root: string, sdk: string, gradleRepository?: string) {
  const options = { cwd: root, env: { ...process.env, JAVA_HOME: sdk }, timeout: 120_000 };
  if (gradleRepository) {
    const { executable, userHome } = gradleInputs();
    await promisify(execFile)(executable, [
      "--offline", "--no-daemon", "--console=plain", "-g", userHome, ":app:testClasses",
    ], options);
    return;
  }
  const executable = process.env.IDE_JAVA_CONTEXT_TEST_MAVEN;
  const repository = process.env.IDE_JAVA_CONTEXT_MAVEN_REPOSITORY;
  assert(executable && repository, "Configure offline Maven for the precompiled fixture");
  await promisify(execFile)(executable, ["-o", `-Dmaven.repo.local=${repository}`, "test-compile"], options);
}

function gradleInputs() {
  const repository = process.env.IDE_JAVA_MIXED_GRADLE_REPOSITORY;
  const executable = process.env.IDE_JAVA_CONTEXT_TEST_GRADLE;
  const userHome = process.env.IDE_JAVA_CONTEXT_GRADLE_USER_HOME;
  assert(repository && path.isAbsolute(repository) && executable && path.isAbsolute(executable) &&
    userHome && path.isAbsolute(userHome), "Configure the offline Gradle repository, executable and user home");
  const repositoryUrl = pathToFileURL(repository).href.replaceAll("'", "%27");
  return { repository, executable, userHome, build: gradleBuild(repositoryUrl), settings: gradleSettings(repositoryUrl) };
}

const unrelatedSource = 'package fixture\ninternal fun other(): Int = 17\n';

Given<StoryWorld>("the packaged Kotlin editor has an isolated Maven JVM project in a workspace subdirectory", { timeout: 60_000 }, async function () {
  await prepare(this, { projectPath: "examples/kotlin service" });
});

Given<StoryWorld>("the packaged Kotlin editor has an isolated Maven JVM project and no configured compiler", { timeout: 60_000 }, async function () {
  await prepare(this, { withoutEnvironmentCompiler: true });
});

Given<StoryWorld>("the packaged Kotlin editor has a RefactorKit daemon and a {word} CLI in a Maven project",
  { timeout: 60_000 }, async function (launcher: string) {
    assert(launcher === "missing" || launcher === "failing");
    await prepare(this, { withoutEnvironmentCompiler: true,
      daemonWithoutCli: launcher === "missing", failingCli: launcher === "failing",
      kotlinSuffix: "\nprivate fun cacheProbe(): Int = 42\nfun cacheReader(): Int = cacheProbe()\n",
    });
  });

Then<StoryWorld>("the person reviews a Kotlin rename, applies it, and undoes it using the daemon",
  { timeout: 180_000 }, async function () {
    const { app, lease, kotlin } = session(this);
    const browser = app.browser();
    const editor = new NativeEditorSurface(app);
    const disk = path.join(lease.paths.workspace, file);
    const expected = kotlin.replaceAll("cacheProbe", "verifiedProbe");
    await selectKotlinNavigationName(app, "private fun cacheProbe");
    await browser.keys(["F2"]);
    const dialog = browser.$('dialog[open][aria-labelledby]');
    await dialog.waitForDisplayed({ timeout: 10_000 });
    assert.equal(await dialog.$("h2").getText(), "Review Kotlin Rename");
    await dialog.$('input[required]').setValue("verifiedProbe");
    await dialog.$("button=Preview").click();
    const apply = dialog.$("button=Apply");
    const error = dialog.$('[role="alert"]');
    await browser.waitUntil(async () => {
      if (await error.isDisplayed()) throw new Error(await error.getText());
      return await apply.isClickable();
    }, { timeout: 45_000 });
    assert.match(await dialog.$("pre").getText(), /private fun verifiedProbe/u);
    assert.equal(await readFile(disk, "utf8"), kotlin);
    await apply.click();
    await dialog.waitForExist({ reverse: true, timeout: 55_000 });
    assert.equal(await readFile(disk, "utf8"), expected);
    await editor.assertBuffer(file, expected);
    const undo = browser.$("button=Undo Kotlin Rename");
    await undo.waitForClickable();
    await undo.click();
    await browser.waitUntil(async () => {
      if (!await undo.isExisting()) return true;
      const feedback = undo.parentElement().$('[role="alert"]');
      if (await feedback.isDisplayed()) throw new Error(await feedback.getText());
      return false;
    }, { timeout: 45_000, timeoutMsg: "Undo Kotlin Rename did not finish" });
    assert.equal(await readFile(disk, "utf8"), kotlin);
    await editor.assertBuffer(file, kotlin);
    await browser.$('span[role="status"]=Kotlin rename undone.').waitForDisplayed();
  });

function kotlinProjectJdkField(app: NativeDesktopApplication) {
  return app.browser().$('section[aria-label="Java project context"] input[placeholder="Full JDK directory"]');
}

function kotlinDefinitionNotice(app: NativeDesktopApplication) {
  return app.browser().$('[role="status"][aria-label="Kotlin Go to Definition"]');
}

async function incompatibleKotlinJdk() {
  const sdk = process.env.IDE_KOTLIN_UNSUPPORTED_JDK;
  assert(sdk && path.isAbsolute(sdk), "Configure the full JDK 25 for Kotlin recovery");
  assert.match(await readFile(path.join(sdk, "release"), "utf8"), /^JAVA_VERSION="25\./m);
  return sdk;
}

Given<StoryWorld>("the packaged Kotlin editor has an isolated Maven JVM project with an incompatible selected JDK",
  { timeout: 60_000 }, async function () {
    const incompatibleJdk = await incompatibleKotlinJdk();
    assert(process.env[compilerVariable] && process.env[classpathVariable], "Configure the supported Kotlin compiler");
    await prepare(this);
    const { app } = session(this);
    const browser = app.browser();
    await browser.$('[role="tab"][aria-label="Project"]').click();
    const sdk = kotlinProjectJdkField(app);
    await sdk.waitForEnabled();
    await sdk.setValue(incompatibleJdk);
    assert.equal(await sdk.getValue(), incompatibleJdk);
    await browser.$('[role="tab"][aria-label="Files"]').click();
  });

Then<StoryWorld>("Kotlin F12 offers Java Project and leaves the caller intact", { timeout: 35_000 }, async function () {
  const { app, lease, kotlin } = session(this);
  const browser = app.browser();
  const notice = kotlinDefinitionNotice(app);
  await browser.waitUntil(async () => await notice.isDisplayed() &&
    (await notice.getText()).includes("RefactorKit cannot analyze Kotlin with the selected JDK version"),
  { timeout: 25_000, timeoutMsg: "F12 did not report the RefactorKit JDK compatibility refusal" });
  await notice.$("button=Open Java Project").waitForClickable();
  assert.equal(await notice.$("button=Open Kotlin compiler settings").isExisting(), false);
  const surface = new NativeEditorSurface(app);
  assert.equal(await surface.tab(file).getAttribute("aria-selected"), "true");
  await surface.assertDirty(file, false);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
});

When<StoryWorld>("the person opens Java Project from the refusal and selects the supported JDK", async function () {
  const { app } = session(this);
  const browser = app.browser();
  const supportedJdk = process.env.IDE_KOTLIN_STRUCTURE_TEST_JDK;
  assert(supportedJdk);
  await kotlinDefinitionNotice(app).$("button=Open Java Project").click();
  const activity = browser.$('[role="tab"][aria-label="Project"]');
  await browser.waitUntil(async () => (await activity.getAttribute("aria-selected")) === "true",
    { timeout: 8_000, timeoutMsg: "The JDK recovery action did not open Java Project" });
  const sdk = kotlinProjectJdkField(app);
  await sdk.waitForEnabled();
  assert.equal(await sdk.getValue(), process.env.IDE_KOTLIN_UNSUPPORTED_JDK);
  await sdk.setValue(supportedJdk);
  assert.equal(await sdk.getValue(), supportedJdk);
  await browser.$('[role="tab"][aria-label="Files"]').click();
});

Then<StoryWorld>("the editor closes without compiling or modifying the project", async function () {
  const { app, lease, kotlin, buildTool, failingLauncherDirectory } = session(this);
  const buildFiles = buildTool === "gradle" ? [
    [gradleBuildPath, gradleInputs().build], ["settings.gradle", gradleInputs().settings], ["gradle.properties", gradleProperties],
  ] : [["pom.xml", pom]];
  for (const [filePath, expected] of [[file, kotlin], [remote, remoteSource], [javaCaller, javaCallerSource], ...buildFiles]) {
    assert.equal(await readFile(path.join(lease.paths.workspace, filePath), "utf8"), expected);
  }
  await assert.rejects(access(path.join(lease.paths.workspace, buildTool === "gradle" ? "build/classes" : "target")), { code: "ENOENT" });
  await app.closeNativeWindow();
  await app.assertExited();
  if (failingLauncherDirectory) {
    await access(path.join(failingLauncherDirectory, "version-probed"));
    await assert.rejects(access(path.join(failingLauncherDirectory, "unexpected-cli-probe")), { code: "ENOENT" });
  }
});

Given<StoryWorld>("the packaged Kotlin editor has an isolated Gradle JVM project", { timeout: 60_000 }, async function () {
  await prepare(this, { gradleRepository: gradleInputs().repository });
});

Given<StoryWorld>("the packaged Kotlin editor has an isolated Gradle JVM project and no configured compiler", { timeout: 60_000 },
  async function () {
    await prepare(this, { gradleRepository: gradleInputs().repository, withoutEnvironmentCompiler: true });
  });

Then<StoryWorld>("the Kotlin project searches reopen compiler settings and recover after saving", { timeout: 140_000 },
  async function () {
    const { app, lease } = session(this);
    const browser = app.browser();
    const compiler = process.env[compilerVariable];
    const classpath = process.env[classpathVariable];
    assert(compiler && classpath);
    const configuration = path.join(lease.paths.ideHome, "kotlin-compiler.json");
    const form = browser.$('form[aria-label="Kotlin compiler"]');
    const assertSettingsFocus = async () => {
      await form.$("input").waitForEnabled();
      await form.$("input:focus").waitForExist({ timeout: 5_000 });
    };
    const closeSettings = () => browser.$('button[aria-label="Close settings"]').click();

    await assert.rejects(access(configuration), { code: "ENOENT" });
    await browser.$('[role="tab"][aria-label="Navigation"]').click();
    await browser.$('select[aria-label="Navigation view"]').selectByVisibleText("Kotlin Project Symbols");
    const panel = browser.$('section[aria-label="Kotlin Project Symbols"]');
    await panel.$('[aria-label="Kotlin symbol name"]').setValue("Greeter");
    await panel.$("button=Search").click();
    const alert = panel.$('[role="alert"]');
    await alert.waitForDisplayed();
    assert.match(await alert.getText(), /Configure the Kotlin compiler/u);
    await panel.$("button=Open Kotlin compiler settings").click();
    await assertSettingsFocus();
    await closeSettings();

    const openEverywhere = async () => {
      await browser.keys(["Control", "Shift", "e"]);
      const dialog = browser.$('[role="dialog"][aria-label="Search Everywhere"]');
      await dialog.waitForDisplayed();
      await dialog.$('[role="combobox"]').setValue("Greeter");
      await dialog.$("button=Search Kotlin Symbols").click();
      return dialog;
    };
    const unavailable = await openEverywhere();
    await unavailable.$("button=Open Kotlin compiler settings").click();
    await assertSettingsFocus();
    await unavailable.waitForExist({ reverse: true });
    await pasteNativeText(app, form.$("input"), compiler);
    const dependencies = classpath.split(path.delimiter).join("\n");
    await pasteNativeText(app, form.$("textarea"), dependencies);
    assert.equal(await form.$("textarea").getValue(), dependencies);
    await form.$("button=Save Kotlin compiler").click();
    await browser.waitUntil(async () => {
      const error = form.$('[role="alert"]');
      if (await error.isDisplayed()) throw new Error(await error.getText());
      const status = form.$('[role="status"]');
      return await status.isDisplayed() && (await status.getText()) === "Kotlin compiler saved.";
    }, { timeout: 10_000 });
    await closeSettings();

    const ready = await openEverywhere();
    const declaration = ready.$('[role="option"][aria-label^="Kotlin symbol: Greeter"]');
    await declaration.waitForDisplayed({ timeout: 60_000 });
    assert.match(await declaration.getAttribute("aria-label") ?? "", /MAIN.*Greeter\.kt/u);
    await declaration.click();
    await ready.waitForExist({ reverse: true });
    await browser.waitUntil(async () =>
      await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === "Line 2, column 8",
    { timeout: 8_000, timeoutMsg: "Project search did not open the Kotlin declaration" });
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source);
    await assert.rejects(access(path.join(lease.paths.workspace, "build/classes")), { code: "ENOENT" });
    await app.closeNativeWindow();
    await app.assertExited();
  });

Given<StoryWorld>(/^the packaged Kotlin editor has a reciprocal Java and Kotlin (Maven|Gradle) project$/, { timeout: 60_000 },
  async function (buildTool: "Maven" | "Gradle") {
    await prepare(this, {
      reciprocal: true, gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined,
    });
  });

Given<StoryWorld>(/^the packaged Kotlin editor has a reciprocal Java and Kotlin (Maven|Gradle) project with a Kotlin (interface|call chain)$/, { timeout: 60_000 },
  async function (buildTool: "Maven" | "Gradle", fixture: "interface" | "call chain") {
    await prepare(this, {
      reciprocal: true, gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined,
      kotlinSuffix: fixture === "interface" ? implementationSource : callHierarchySource,
    });
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a Kotlin interface and call chain",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Maven" || buildTool === "Gradle");
    await prepare(this, { reciprocal: true, gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined,
      kotlinSuffix: implementationSource + callHierarchySource + inferredNavigationSource });
  });

Then<StoryWorld>("the reciprocal project closes with its Java source intact and no compiled classes", async function () {
  const { app, lease } = session(this);
  assert.equal(await readFile(path.join(lease.paths.workspace, javaCaller), "utf8"), reciprocalJavaCaller);
  assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), remoteSource);
  for (const classes of ["target/classes", "build/classes"])
    await assert.rejects(access(path.join(lease.paths.workspace, classes)), { code: "ENOENT" });
  await app.closeNativeWindow();
  await app.assertExited();
});

When<StoryWorld>("the person adds Kotlin declarations that depend on a Java draft", { timeout: 80_000 }, async function () {
  const { app, kotlin, buildTool } = session(this);
  const surface = new NativeEditorSurface(app);
  if (buildTool === "maven") {
    const browser = app.browser();
    await browser.$('[role="tab"][aria-label="Project"]').click();
    const panel = browser.$('section[aria-label="Java project context"]');
    await panel.$("button=Synchronize project").click();
    await browser.waitUntil(async () => (await panel.getText()).includes("maven-effective-v1 · available"),
      { timeout: 30_000, timeoutMsg: "Maven did not synchronize the project for semantic coloring." });
  }
  await app.browser().$('[role="tab"][aria-label="Files"]').click();
  for (const directory of ["src/main/java", "src/main/java/fixture"])
    await surface.activateTreeItem(directory, "aria-expanded");
  await surface.open(javaCaller, reciprocalJavaCaller);
  await surface.replace(javaCaller, javaOutlineDraft);
  await surface.open(remote, remoteSource);
  await surface.replace(remote, outlineCompanionDraft);
  await surface.tab(file).click();
  await surface.replace(file, kotlinOutlineDraft(kotlin).text);
});

type OutlineSymbol = { kind: "function" | "property"; name: string };
const enumOutlineSymbols: readonly OutlineSymbol[] = [
  { kind: "function", name: enumOutlineName },
  { kind: "property", name: getterOutlineName },
  { kind: "function", name: getterJvmName },
];

function outlineSymbolSelector({ kind, name }: OutlineSymbol) {
  return `button[aria-label="Open ${kind} ${name}"]`;
}

async function openKotlinOutlineSymbols(app: NativeDesktopApplication, text: string, symbols: readonly OutlineSymbol[]) {
  const browser = app.browser();
  await browser.$('[role="tab"][aria-label="Structure"]').click();
  const panel = browser.$('section[aria-label="Kotlin Structure"]');
  const read = panel.$("button=Read Kotlin declarations");
  try {
    await read.waitForEnabled({ timeout: 15_000 });
  } catch (error) {
    throw new Error(`Kotlin Structure did not enable the outline read. Panel text: ${await panel.getText()}`, { cause: error });
  }
  await read.click();
  await browser.waitUntil(async () => {
    const error = panel.$('[role="alert"]');
    if (await error.isExisting()) throw new Error(await error.getText());
    for (const symbol of symbols) {
      if (!(await panel.$(outlineSymbolSelector(symbol)).isDisplayed())) return false;
    }
    return true;
  }, { timeout: 45_000, timeoutMsg: `Kotlin Structure did not list ${symbols.map(symbol => symbol.name).join(", ")}` });
  const lines = text.split("\n");
  for (const symbol of symbols) {
    const { kind, name } = symbol;
    const keyword = kind === "property" ? "val" : "fun";
    const row = lines.findIndex(line => line.startsWith(`${keyword} `) && line.includes(name));
    assert.notEqual(row, -1, `Fixture does not declare ${name}`);
    const column = lines[row]!.indexOf(name) + 1;
    await panel.$(outlineSymbolSelector(symbol)).click();
    await browser.waitUntil(async () =>
      await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") ===
        `Line ${row + 1}, column ${column}`,
    { timeout: 8_000, timeoutMsg: `Structure did not open ${name} at its UTF-16 position` });
  }
}

When<StoryWorld>("the person adds a Kotlin enum reader and a property with a renamed JVM getter", async function () {
  const { app, kotlin } = session(this);
  await new NativeEditorSurface(app).replace(file, kotlin + enumOutlineSource, true, { revealStart: true });
});

Then<StoryWorld>("Kotlin Structure opens those declarations in the draft", { timeout: 80_000 }, async function () {
  const { app, lease, kotlin } = session(this);
  await openKotlinOutlineSymbols(app, kotlin + enumOutlineSource, enumOutlineSymbols);
  await new NativeEditorSurface(app).assertDirty(file, true);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
});

When<StoryWorld>("the person saves those Kotlin declarations", { timeout: 55_000 }, async function () {
  const { app, lease, kotlin, buildTool } = session(this);
  const surface = new NativeEditorSurface(app);
  const before = buildTool === "gradle" ? await readKotlinProjectTrace(lease) : undefined;
  await surface.save(file);
  await surface.assertDirty(file, false);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin + enumOutlineSource);
  const browser = app.browser();
  const panel = browser.$('section[aria-label="Kotlin Structure"]');
  await browser.waitUntil(async () => {
    for (const symbol of enumOutlineSymbols) {
      if (await panel.$(outlineSymbolSelector(symbol)).isExisting()) return false;
    }
    return true;
  }, { timeout: 8_000, timeoutMsg: "The draft outline remained available after saving" });
  await surface.focus(file);
  await browser.keys(["Control", "Home"]);
  await browser.waitUntil(async () =>
    await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === "Line 1, column 1",
  { timeout: 8_000, timeoutMsg: "The cursor did not move away from the previous declaration" });
  if (before) {
    const snapshot = before.filter(row => row.event === "project.context.response" && row.details.status === "available")
      .at(-1)?.details.observedSnapshotHash;
    assert.ok(snapshot, "The Gradle draft did not have an evaluated project context");
    await browser.waitUntil(async () => {
      const updates = (await readKotlinProjectTrace(lease)).slice(before.length);
      assert.equal(updates.some(row => row.details.gradleEvaluationRequested === true), false,
        "Saving a Kotlin source evaluated Gradle again");
      const refresh = updates.find(row => row.event === "project.context.request" && row.details.gradleReceiptPresent === true);
      return refresh !== undefined && updates.some(row => row.event === "project.context.response" &&
        row.details.requestId === refresh.details.requestId && row.details.status === "available" &&
        Boolean(row.details.observedSnapshotHash) && row.details.observedSnapshotHash !== snapshot);
    }, { timeout: 30_000, timeoutMsg: "The Kotlin save did not refresh the existing Gradle context" });
    await browser.$('[role="tab"][aria-label="Project"]').click();
    const project = browser.$('section[aria-label="Java project context"]');
    await browser.waitUntil(async () => (await project.getText()).includes("gradle-effective-v1 · available"),
      { timeout: 15_000, timeoutMsg: "Java Project did not publish the refreshed Gradle context" });
  }
});

Then<StoryWorld>("Kotlin Structure opens those declarations in the saved file and the IDE closes without compiling", { timeout: 95_000 },
  async function () {
    const { app, lease, kotlin } = session(this);
    await openKotlinOutlineSymbols(app, kotlin + enumOutlineSource, enumOutlineSymbols);
    await new NativeEditorSurface(app).assertDirty(file, false);
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin + enumOutlineSource);
    assert.equal(await readFile(path.join(lease.paths.workspace, javaCaller), "utf8"), reciprocalJavaCaller);
    assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), remoteSource);
    for (const classes of ["target/classes", "build/classes"])
      await assert.rejects(access(path.join(lease.paths.workspace, classes)), { code: "ENOENT" });
    await app.closeNativeWindow();
    await app.assertExited();
  });

Then<StoryWorld>("Kotlin Structure opens the current declaration from the draft", { timeout: 180_000 }, async function () {
  const { app, lease, kotlin } = session(this);
  const browser = app.browser();
  const surface = new NativeEditorSurface(app);
  const panel = browser.$('section[aria-label="Kotlin Structure"]');
  const symbol = (name: string) => panel.$(`button[aria-label="Open function ${name}"]`);
  const first = kotlinOutlineDraft(kotlin);
  const moved = kotlinOutlineDraft(kotlin, true);
  await openKotlinOutlineSymbols(app, first.text, [{ kind: "function", name: first.name }]);
  const highlight = async (colored: boolean) => {
    let observation: { color?: string; functionColor?: string; visible?: boolean } = {};
    try {
      await browser.waitUntil(async () => {
        observation = await browser.execute(() => {
          const line = Array.from(document.querySelectorAll(".monaco-editor .view-line"))
            .find(row => row.textContent?.includes("previewValue()"));
          const call = Array.from(line?.querySelectorAll("span[class]") ?? [])
            .find(span => span.textContent?.includes("previewValue"));
          const functionColor = document.documentElement.classList.contains("dark") ||
            matchMedia("(prefers-color-scheme: dark)").matches ? "rgb(220, 220, 170)" : "rgb(121, 94, 38)";
          return { color: call ? getComputedStyle(call).color : undefined, functionColor, visible: Boolean(line) };
        });
        return observation.color !== undefined && (observation.color === observation.functionColor) === colored;
      }, { timeout: 60_000 });
    } catch (error) {
      throw new Error(`The Kotlin call did not ${colored ? "gain" : "lose"} its compiler color. ${JSON.stringify(observation)}`, { cause: error });
    }
  };
  await highlight(true);
  await surface.tab(javaCaller).click();
  await surface.replace(javaCaller, javaOutlineDraft.replace("draftOutlineNumber()", "differentOutlineNumber()"));
  await surface.tab(file).click();
  await highlight(false);
  await browser.$('[role="tab"][aria-label="Structure"]').click();
  const read = panel.$("button=Read Kotlin declarations");
  await read.waitForEnabled({ timeout: 15_000 });
  await read.click();
  const refusal = panel.$('[role="alert"]');
  await refusal.waitForDisplayed({ timeout: 35_000 });
  assert.match(await refusal.getText(), /RefactorKit daemon rejected the request|could not verify declarations/);
  await highlight(false);
  await surface.tab(javaCaller).click();
  await surface.replace(javaCaller, javaOutlineDraft);
  await surface.tab(file).click();
  await highlight(true);
  assert.equal(await symbol("previewValue").isExisting(), false);
  await surface.replace(file, moved.text);
  assert.equal(await symbol(first.name).isExisting(), false);
  await openKotlinOutlineSymbols(app, moved.text, [{ kind: "function", name: moved.name }]);
  assert.equal(await symbol("previewValue").isExisting(), false);
  await surface.assertDirty(file, true);
  await surface.assertDirty(remote, true);
  await surface.assertDirty(javaCaller, true);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
  assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), remoteSource);
  assert.equal(await readFile(path.join(lease.paths.workspace, javaCaller), "utf8"), reciprocalJavaCaller);
});

Then<StoryWorld>("the IDE discards the outline drafts and closes cleanly", async function () {
  const { app, lease, kotlin } = session(this);
  const surface = new NativeEditorSurface(app);
  await surface.discardUsingDisk(file, kotlin, { expectedBuffer: kotlinOutlineDraft(kotlin, true).text });
  await surface.tab(remote).click();
  await surface.discardUsingDisk(remote, remoteSource, { expectedBuffer: outlineCompanionDraft });
  await surface.tab(javaCaller).click();
  await surface.discardUsingDisk(javaCaller, reciprocalJavaCaller, { expectedBuffer: javaOutlineDraft });
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
  assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), remoteSource);
  assert.equal(await readFile(path.join(lease.paths.workspace, javaCaller), "utf8"), reciprocalJavaCaller);
  for (const classes of ["target/classes", "build/classes"])
    await assert.rejects(access(path.join(lease.paths.workspace, classes)), { code: "ENOENT" });
  await app.closeNativeWindow();
  await app.assertExited();
});

async function openKotlinGradleSettings(app: NativeDesktopApplication) {
  const { executable, userHome } = gradleInputs();
  const browser = app.browser();
  await browser.$('[role="tab"][aria-label="Project"]').click();
  const panel = browser.$('section[aria-label="Java project context"]');
  const settings = panel.$(".//details[summary='Gradle settings']");
  if ((await settings.getAttribute("open")) === null) await settings.$("summary").click();
  await panel.$("#java-gradle-executable").setValue(executable);
  await panel.$("#java-gradle-user-home").setValue(userHome);
  return panel;
}

async function evaluateKotlinGradleProject(app: NativeDesktopApplication, activeFile = file) {
  const browser = app.browser();
  const panel = browser.$('section[aria-label="Java project context"]');
  await panel.$("button=Evaluate Gradle project").click();
  await browser.waitUntil(async () => (await panel.getText()).includes("gradle-effective-v1 · available"),
    { timeout: 135_000, timeoutMsg: "Gradle evaluation did not supply an effective project context" });
  await browser.$('[role="tab"][aria-label="Files"]').click();
  await new NativeEditorSurface(app).tab(activeFile).click();
}

When<StoryWorld>("the person evaluates the selected Gradle project", { timeout: 155_000 }, async function () {
  const { app } = session(this);
  await openKotlinGradleSettings(app);
  await evaluateKotlinGradleProject(app);
});

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a single test framework", { timeout: 60_000 },
  async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", testTemplate: true,
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

async function loadKotlinClasspath(app: NativeDesktopApplication, buildTool: "maven" | "gradle", activeFile: string) {
  if (buildTool === "gradle") {
    await openKotlinGradleSettings(app);
    await evaluateKotlinGradleProject(app, activeFile);
    return;
  }
  const browser = app.browser();
  await browser.$('[role="tab"][aria-label="Project"]').click();
  const panel = browser.$('section[aria-label="Java project context"]');
  await panel.$("button=Synchronize project").click();
  await browser.waitUntil(async () => (await panel.getText()).includes("maven-effective-v1 · available"), { timeout: 60_000 });
  await browser.$('[role="tab"][aria-label="Files"]').click();
}

When<StoryWorld>("the person loads the project's evaluated classpath", { timeout: 155_000 }, async function () {
  const { app, buildTool } = session(this);
  await loadKotlinClasspath(app, buildTool, testKotlinFile);
});

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with licensed and annotated Kotlin files",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    const additionalSources = Object.fromEntries(importPreambles.map(({ path, header, body, eol }) =>
      [path, [...header, "", body, ""].join(eol)],
    ));
    for (const { path, saved } of organizePreambles) additionalSources[path] = saved;
    await prepare(this, { testBuildState: "cold", additionalSources, discoverRuntimeFromPath: true,
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

async function openSavedKotlinFixture(editor: NativeEditorSurface, file: string, saved?: string) {
  const directories = file.split("/").slice(0, -1);
  for (const [index] of directories.entries()) {
    await editor.activateTreeItem(directories.slice(0, index + 1).join("/"), "aria-expanded");
  }
  await editor.open(file, saved?.replaceAll("\r\n", "\n"));
}

async function runKotlinEditorCommand(app: NativeDesktopApplication, file: string, label: string) {
  const browser = app.browser();
  await browser.$("button=Commands").click();
  const palette = browser.$('[role="dialog"][aria-label="Command palette"]');
  await palette.waitForDisplayed();
  await palette.$('input[aria-label="Search commands"]').setValue(label);
  const command = palette.$(`[role="option"][aria-label^="${label}"]`);
  try {
    await command.waitForDisplayed({ timeout: 10_000 });
  } catch (error) {
    const state = await browser.execute(() => document.body.innerText.split("\n").filter(line =>
      /Kotlin|Synchroniz|No commands|compiler|JDK/i.test(line)).slice(-22).join("\n"));
    throw new Error(`${file}: ${state}`, { cause: error });
  }
  await command.click();
}

function extensionReturnReviewFixtures(parameterCount: number) {
  return ([
    ["main", "returnScore", "ReturnMain.kt", "String", "Int", '"x"', "(7)", "length", "this"],
    ["test", "testReturnScore", "ReturnTest.kt", "Int", "String", "1", '"abc"', "this", "length"],
  ] as const).map(([scope, name, filename, receiverType, peerType, value, peer, operand, peerOperand]) => {
    const parameters = parameterCount === 1 ? "value: Int" : "";
    const args = parameterCount === 1 ? "41" : "";
    const namedOrEmpty = parameterCount === 1 ? "value = 41" : "/* no arguments */";
    const body = `${operand} + ${parameterCount === 1 ? "value" : scope === "main" ? "41" : "(fromJava() + 2)"}`;
    const declaration = `private fun ${receiverType}.${name}(${parameters}): Int = ${body}`;
    const first = `receiver().${name}(${args})`;
    const literal = scope === "main" ? value : `(${value})`;
    const second = `${literal}.${name}(${namedOrEmpty})`;
    const saved = [
      "package fixture",
      "private var receiverReads = 0",
      `private fun receiver(): ${receiverType} { receiverReads += 1; return ${value} }`,
      declaration,
      `private fun ${peerType}.${name}(${parameters}): Int = ${peerOperand} + 4`,
      `private fun ${name}(flag: Boolean): Int = if (flag) 3 else 0`,
      'private fun label(value: Int): String = "int:$value"',
      'private fun label(value: Long): String = "long:$value"',
      `fun ${scope}ReturnAnswer(): String = label(/* 😀 */ ${first}) + label(${second}) + ":" + receiverReads + ":" + ${peer}.${name}(${args}) + ":" + ${name}(true)`,
      "",
    ].join("\n");
    const widenedBody = `: Long = (${body}).toLong()`;
    const expected = saved
      .replace(declaration, `private fun ${receiverType}.${name}(${parameters})${widenedBody}`)
      .replace(`label(/* 😀 */ ${first})`, `label(/* 😀 */ java.lang.Math.toIntExact(${first}))`)
      .replace(`label(${second})`, `label(java.lang.Math.toIntExact(${second}))`);
    return { file: `app/src/${scope}/kotlin/fixture/${filename}`, saved, expected, widenedBody,
      selection: scope === "test" ? `/* 😀 */ receiver().${name}` : `private fun ${receiverType}.${name}` };
  });
}

function safeCallReturnReviewFixtures(parameterCount: number, suspendFunction = false) {
  return ([
    ["main", "returnScore", "ReturnMain.kt"],
    ["test", "testReturnScore", "ReturnTest.kt"],
  ] as const).map(([scope, name, filename]) => {
    const parameters = parameterCount === 1 ? "value: Int" : "";
    const args = parameterCount === 1 ? "41" : "";
    const member = scope === "test";
    const modifier = suspendFunction ? "suspend " : "";
    const receiverType = suspendFunction && parameterCount === 1 ? "Int" : "String";
    const receiverValue = receiverType === "Int" ? "1" : '"x"';
    const body = `${member ? "1" : receiverType === "Int" ? "this" : "length"} + ${parameterCount === 1 ? "value" : member ? "(fromJava() + 2)" : "41"}`;
    const declarationName = member ? name : `${receiverType}.${name}`;
    const declaration = `private ${modifier}fun ${declarationName}(${parameters}): Int = ${body}`;
    const first = `receiver(true)?.${name}(${args})`;
    const second = `receiver(false)?.${name}(${args})`;
    const declarations = [
      member
        ? "private fun receiver(present: Boolean): TestReturnBox? = if (present) this else null"
        : `private fun receiver(present: Boolean): ${receiverType}? = if (present) ${receiverValue} else null`,
      declaration,
      'private fun label(value: Int?): String = "int:$value"',
      'private fun label(value: Long?): String = "long:$value"',
      `${modifier}fun answer(): String = label(/* 😀 */ ${first}) + ":" + label(${second})`,
    ];
    const saved = member
      ? ["package fixture", "private class TestReturnBox {", ...declarations.map(line => `    ${line}`), "}", ""].join("\n")
      : ["package fixture", ...declarations, ""].join("\n");
    const widenedBody = `: Long = (${body}).toLong()`;
    const checkedResult = "?.let { widenedResult -> java.lang.Math.toIntExact(widenedResult) }";
    const expected = saved
      .replace(declaration, `private ${modifier}fun ${declarationName}(${parameters})${widenedBody}`)
      .replace(first, first + checkedResult)
      .replace(second, second + checkedResult);
    return { file: `app/src/${scope}/kotlin/fixture/${filename}`, saved, expected, widenedBody,
      selection: member ? `/* 😀 */ receiver(true)?.${name}` : `private ${modifier}fun ${declarationName}` };
  });
}

function blockReturnReviewFixtures(parameterCount: number) {
  return ([
    ["main", "returnScore", "ReturnMain.kt"],
    ["test", "testReturnScore", "ReturnTest.kt"],
  ] as const).map(([scope, name, filename]) => {
    const parameters = parameterCount === 1 ? "value: Int" : "";
    const args = parameterCount === 1 ? "21" : "";
    const nonlocalValue = parameterCount === 1 ? "value * 2" : "fromJava() + 3";
    const declaration = `private fun ${name}(${parameters}): Int {`;
    const source = [
      "private var cleanup = 0",
      declaration,
      "    if (cleanup != 0) return /* preserve */ 42",
      "    return try {",
      "        repeat(2) { index ->",
      "            if (index == 0) return@repeat",
      `            if (index == 1) return ${nonlocalValue}`,
      "        }",
      "        18",
      "    } finally { cleanup += 1 }",
      "}",
      'private fun label(value: Int): String = "int:$value"',
      'private fun label(value: Long): String = "long:$value"',
      `fun answer(): String = label(/* 😀 */ ${name}(${args}))`,
    ];
    const member = scope === "test";
    const saved = member
      ? ["package fixture", "private class TestReturnBox {", ...source.map(line => `    ${line}`), "}"].join("\n")
      : ["package fixture", ...source].join("\n");
    const expected = saved
      .replace(declaration, declaration.replace(": Int {", ": Long {"))
      .replace("return /* preserve */ 42", "return /* preserve */ (42).toLong()")
      .replace("return try {", "return (try {")
      .replace(`return ${nonlocalValue}`, `return (${nonlocalValue}).toLong()`)
      .replace("} finally { cleanup += 1 }", "} finally { cleanup += 1 }).toLong()")
      .replace(`label(/* 😀 */ ${name}(${args}))`, `label(/* 😀 */ java.lang.Math.toIntExact(${name}(${args})))`);
    return { file: `app/src/${scope}/kotlin/fixture/${filename}`, saved, expected, widenedBody: ": Long {",
      declaration,
      selection: member ? `/* 😀 */ ${name}` : `private fun ${name}` };
  });
}

function suspendReturnReviewFixtures(parameterCount: number, fixedJvmName = false) {
  assert(parameterCount === 0 || parameterCount === 1);
  return (["main", "test"] as const).map(scope => {
    const name = scope === "main" ? "mainSuspendScore" : "testSuspendScore";
    const parameters = parameterCount === 1 ? "value: Int" : "";
    const operand = parameterCount === 1 ? "value" : "21";
    const suspend = !fixedJvmName || scope === "test" ? "suspend " : "";
    const jvmAnnotation = fixedJvmName ? [`@JvmName("${scope}ReturnAbi")`] : [];
    const declaration = `private ${suspend}fun ${name}(${parameters}): Int {`;
    const call = `${name}(${parameterCount === 1 ? "21" : ""})`;
    const saved = [
      "package fixture",
      ...jvmAnnotation,
      declaration,
      "    val input = fromJava()",
      "    if (input < 0) return 7",
      `    return input + ${operand}`,
      "}",
      ...jvmAnnotation,
      `private ${suspend}fun ${name}(other: String): Int = other.length`,
      'private fun label(value: Int): String = "int:$value"',
      'private fun label(value: Long): String = "long:$value"',
      `${suspend}fun ${scope}SuspendAnswer(): String = label(/* 😀 */ ${call}) + ":" + ${name}("box")`,
    ].join("\n");
    const widenedBody = ": Long {";
    const expected = saved
      .replace(declaration, declaration.replace(": Int {", widenedBody))
      .replace("return 7", "return (7).toLong()")
      .replace(`return input + ${operand}`, `return (input + ${operand}).toLong()`)
      .replace(`label(/* 😀 */ ${call})`, `label(/* 😀 */ java.lang.Math.toIntExact(${call}))`);
    return { file: `app/src/${scope}/kotlin/fixture/${scope}SuspendReturn.kt`, saved, expected, widenedBody,
      declaration,
      selection: scope === "main" ? `private ${suspend}fun ${name}` : `/* 😀 */ ${name}` };
  });
}

function recursiveReturnReviewFixtures() {
  return (["main", "test"] as const).map(scope => {
    const member = scope === "test";
    const name = member ? "testDepth" : "mainDepth";
    const modifier = member ? "suspend " : "";
    const declaration = `private ${modifier}fun ${name}(depth: Int): Int {`;
    const recursive = `${name}(depth - 1)`;
    const inner = `${name}(0)`;
    const outer = `${name}(${inner})`;
    const wrap = (call: string) => `java.lang.Math.toIntExact(${call})`;
    const source = [
      declaration,
      "    if (depth <= 0) return 41",
      "    if (depth == 1) return 42",
      `    return ${recursive}`,
      "}",
      'private fun label(value: Int): String = "int:$value"',
      'private fun label(value: Long): String = "long:$value"',
      `${modifier}fun answer(): String = label(/* 😀 */ ${outer})`,
    ];
    const saved = member
      ? ["package fixture", "private class TestRecursion {", ...source.map(line => `    ${line}`), "}"].join("\n")
      : ["package fixture", ...source].join("\n");
    const widenedBody = ": Long {";
    const expected = saved
      .replace(declaration, declaration.replace(": Int {", widenedBody))
      .replace("return 41", "return (41).toLong()")
      .replace("return 42", "return (42).toLong()")
      .replace(`return ${recursive}`, `return (${wrap(recursive)}).toLong()`)
      .replace(outer, wrap(`${name}(${wrap(inner)})`));
    return { file: `app/src/${scope}/kotlin/fixture/${scope}RecursiveReturn.kt`, saved, expected, widenedBody,
      declaration,
      selection: member ? `/* 😀 */ ${name}` : `private fun ${name}` };
  });
}

function overloadedReturnReviewFixtures(parameterCount: number) {
  assert(parameterCount === 0 || parameterCount === 1);
  return (["main", "test"] as const).map(scope => {
    const name = scope === "main" ? "mainScore" : "testScore";
    const parameters = parameterCount === 1 ? "value: Int" : "";
    const argument = parameterCount === 1 ? "21" : "";
    const body = parameterCount === 1 ? "value * 2" : "40 + 2";
    const declaration = `private fun ${name}(${parameters}): Int {`;
    const call = `${name}(${argument})`;
    const saved = [
      "package fixture",
      declaration,
      `    return ${body}`,
      "}",
      `private fun ${name}(text: String): Int = text.length`,
      `private fun ${name}(wide: Long): Int = wide.toInt()`,
      `private val retainedReader: (String) -> Int = ::${name}`,
      'private fun label(value: Int): String = "int:$value"',
      'private fun label(value: Long): String = "long:$value"',
      `fun ${scope}OverloadAnswer(): String =`,
      `    label(/* 😀 */ ${call}) + ":" + ${name}("box") + ":" + ${name}(9L) + retainedReader("retained")`,
    ].join("\n");
    const widenedBody = ": Long {";
    const expected = saved
      .replace(declaration, declaration.replace(": Int {", widenedBody))
      .replace(`return ${body}`, `return (${body}).toLong()`)
      .replace(`label(/* 😀 */ ${call})`, `label(/* 😀 */ java.lang.Math.toIntExact(${call}))`);
    return { file: `app/src/${scope}/kotlin/fixture/${scope}OverloadedReturn.kt`, saved, expected, widenedBody,
      declaration,
      selection: scope === "main" ? `private fun ${name}` : `/* 😀 */ ${name}` };
  });
}

function checkedReturnReviewFixtures(inferred = false, nullable = false) {
  return (["main", "test"] as const).map(scope => {
    const member = scope === "test";
    const name = member ? "testCheckedScore" : "mainCheckedScore";
    const modifier = member ? "suspend " : "";
    const signature = `private ${modifier}fun ${name}(value: Long)`;
    const expression = `if (value == 0L) ${nullable ? "null" : "7L"} else value * 2L`;
    const declaration = inferred ? `${signature} = ${expression}` : `${signature}: Long {`;
    const call = member ? `receiver()?.${name}(21L)` : `${name}(21L)`;
    const source = [
      ...(member ? ["private fun receiver(): CheckedReturnBox? = this"] : []),
      declaration,
      ...(inferred ? [] : ["    if (value == 0L) return 7L", "    return value * 2L", "}"]),
      `private fun label(value: Long${member || nullable ? "?" : ""}): String = "long:$value"`,
      `private fun label(value: Int${member || nullable ? "?" : ""}): String = "int:$value"`,
      `${modifier}fun answer(): String = label(/* 😀 */ ${call})`,
    ];
    const saved = member
      ? ["package fixture", "private class CheckedReturnBox {", ...source.map(line => `    ${line}`), "}"].join("\n")
      : ["package fixture", ...source].join("\n");
    const widenedBody = nullable
      ? `: Int? = (${expression})?.let { result -> java.lang.Math.toIntExact(result) }`
      : inferred ? `: Int = java.lang.Math.toIntExact(${expression})` : ": Int {";
    const adapted = member || nullable
      ? `${member ? call : `(${call})`}?.let { widenedResult -> widenedResult.toLong() }`
      : `(${call}).toLong()`;
    const expected = saved
      .replace(declaration, signature + widenedBody)
      .replace("return 7L", "return java.lang.Math.toIntExact(7L)")
      .replace("return value * 2L", "return java.lang.Math.toIntExact(value * 2L)")
      .replace(`label(/* 😀 */ ${call})`, `label(/* 😀 */ ${adapted})`);
    return { file: `app/src/${scope}/kotlin/fixture/${scope}CheckedReturn.kt`, saved, expected, widenedBody,
      declaration: inferred ? undefined : declaration,
      selection: member ? `/* 😀 */ receiver()?.${name}` : `private fun ${name}` };
  });
}

function returnReviewFixtures(parameterCount: number, family: "top-level" | "member" | "extension" | "safe") {
  assert(parameterCount === 0 || parameterCount === 1);
  if (family === "extension") return extensionReturnReviewFixtures(parameterCount);
  if (family === "safe") return safeCallReturnReviewFixtures(parameterCount);
  return ([
    ["main", "returnScore", "ReturnMain.kt"],
    ["test", "testReturnScore", "ReturnTest.kt"],
  ] as const).map(([scope, name, filename]) => {
    const parameterList = parameterCount === 1 ? "(value: Int)" : scope === "main" ? "(\n)" : "()";
    const body = parameterCount === 1 ? "value * 2" : scope === "main" ? "40 + 2" : "fromJava() + 3";
    const declaration = `private fun ${name}${parameterList}: Int = ${body}`;
    const call = `${name}(${parameterCount === 1 ? "Int.MAX_VALUE" : ""})`;
    const secondCall = `${name}(${parameterCount === 1 ? "value = 21" : "/* no arguments */"})`;
    const calls = [
      family === "member" ? `this.${call}` : call,
      family === "member" ? `receiver().${secondCall}` : secondCall,
    ];
    const declarations = [
      declaration,
      'private fun label(value: Int): String = "int:$value"',
      'private fun label(value: Long): String = "long:$value"',
    ];
    const answer = `label(/* 😀 */ ${calls[0]}) + label(${calls[1]}) + label(42L)`;
    const owner = scope === "main" ? "MainReturnCounter" : "TestReturnCounter";
    const saved = family === "member"
      ? [
        "package fixture",
        `private class ${owner} {`,
        "    private var receiverReads = 0",
        `    private fun receiver(): ${owner} { receiverReads += 1; return this }`,
        ...declarations.map(line => `    ${line}`),
        `    private fun ${name}(other: String): Int = other.length`,
        `    fun result(): String = ${answer} + ":" + receiverReads + ":" + ${name}("box")`,
        "}",
        "",
      ].join("\n")
      : [
        "package fixture", ...declarations, `fun ${scope}ReturnAnswer(): String = ${answer}`,
        ...(scope === "test" ? ["fun productionWitness(): Int = fromJava()"] : []), "",
      ].join("\n");
    const widenedBody = `: Long = (${body}).toLong()`;
    const expected = saved
      .replace(declaration, `private fun ${name}${parameterList}${widenedBody}`)
      .replace(`label(/* 😀 */ ${calls[0]})`, `label(/* 😀 */ java.lang.Math.toIntExact(${calls[0]}))`)
      .replace(`label(${calls[1]})`, `label(java.lang.Math.toIntExact(${calls[1]}))`);
    return { file: `app/src/${scope}/kotlin/fixture/${filename}`, saved, expected, widenedBody,
      selection: scope === "test" ? `/* 😀 */ ${family === "member" ? "this." : ""}${name}` : `private fun ${name}` };
  });
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with Kotlin block bodies and {int} target parameters",
  { timeout: 60_000 }, async function (buildTool: string, parameterCount: number) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(blockReturnReviewFixtures(parameterCount).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with {word} calls and {int} target parameters",
  { timeout: 60_000 }, async function (buildTool: string, family: string, parameterCount: number) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    assert(family === "top-level" || family === "member" || family === "extension" || family === "safe");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(returnReviewFixtures(parameterCount, family).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Return Type for {word} calls with {int} parameters preserves overload bindings and Undo restores the file",
  { timeout: 375_000 }, async function (family: string, parameterCount: number) {
    assert(family === "top-level" || family === "member" || family === "extension" || family === "safe");
    await verifyReturnTypeReview(this, returnReviewFixtures(parameterCount, family));
  });

Then<StoryWorld>("Kotlin Return Type in block bodies with {int} parameters preserves the return paths and Undo restores the file",
  { timeout: 375_000 }, async function (parameterCount: number) {
    await verifyReturnTypeReview(this, blockReturnReviewFixtures(parameterCount));
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with suspend functions and {int} target parameters",
  { timeout: 60_000 }, async function (buildTool: string, parameterCount: number) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(suspendReturnReviewFixtures(parameterCount).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Return Type for suspend functions with {int} parameters preserves the caller overload and Undo restores the file",
  { timeout: 375_000 }, async function (parameterCount: number) {
    await verifyReturnTypeReview(this, suspendReturnReviewFixtures(parameterCount));
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with fixed JVM names and {int} target parameters",
  { timeout: 60_000 }, async function (buildTool: string, parameterCount: number) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(suspendReturnReviewFixtures(parameterCount, true).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Return Type for fixed JVM names with {int} parameters preserves the annotation and Undo restores the file",
  { timeout: 375_000 }, async function (parameterCount: number) {
    await verifyReturnTypeReview(this, suspendReturnReviewFixtures(parameterCount, true));
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with suspend receivers and {int} target parameters",
  { timeout: 60_000 }, async function (buildTool: string, parameterCount: number) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(safeCallReturnReviewFixtures(parameterCount, true).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Return Type for suspend receivers with {int} parameters preserves safe calls and Undo restores the file",
  { timeout: 375_000 }, async function (parameterCount: number) {
    await verifyReturnTypeReview(this, safeCallReturnReviewFixtures(parameterCount, true));
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with recursive functions",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(recursiveReturnReviewFixtures().map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Return Type preserves recursive and nested calls and Undo restores the file",
  { timeout: 375_000 }, async function () {
    await verifyReturnTypeReview(this, recursiveReturnReviewFixtures());
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with overloaded functions and {int} target parameters",
  { timeout: 60_000 }, async function (buildTool: string, parameterCount: number) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(overloadedReturnReviewFixtures(parameterCount).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Return Type for overloaded functions with {int} parameters preserves the other overloads and Undo restores the file",
  { timeout: 375_000 }, async function (parameterCount: number) {
    await verifyReturnTypeReview(this, overloadedReturnReviewFixtures(parameterCount));
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with explicit Long results",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(checkedReturnReviewFixtures().map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews a checked Kotlin return conversion to Int and Undo restores the file",
  { timeout: 375_000 }, async function () {
    await verifyReturnTypeReview(this, checkedReturnReviewFixtures(), "Int");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with inferred Long results",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(checkedReturnReviewFixtures(true).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews a checked conversion of an inferred Kotlin return and Undo restores the signature",
  { timeout: 375_000 }, async function () {
    await verifyReturnTypeReview(this, checkedReturnReviewFixtures(true), "Int");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with nullable Long results",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(checkedReturnReviewFixtures(true, true).map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews a checked conversion that preserves nullable Kotlin returns and can Undo it",
  { timeout: 375_000 }, async function () {
    await verifyReturnTypeReview(this, checkedReturnReviewFixtures(true, true), "Int");
  });

const publicReturnKotlin = "app/src/main/kotlin/fixture/PublicScores.kt";
const publicReturnJava = "app/src/main/java/fixture/ReturnCaller.java";
const publicReturnSources = {
  [publicReturnKotlin]: [
    "package fixture",
    "fun publicScore(value: Int): Int = value * 2",
    'private fun label(value: Int): String = "int:$value"',
    'private fun label(value: Long): String = "long:$value"',
    "fun fromKotlin(): String = label(/* 😀 */ publicScore(21))",
    "",
  ].join("\n"),
  [publicReturnJava]: [
    "package fixture;",
    "public class ReturnCaller {",
    '    private static String label(int value) { return "int:" + value; }',
    '    private static String label(long value) { return "long:" + value; }',
    "    public static String answer() { return label(/* 😀 */ PublicScoresKt.publicScore(21)); }",
    "}", "",
  ].join("\n"),
};

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public Kotlin return used in Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: publicReturnSources,
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person approves and reviews the public return type change and can Undo both files",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "same-file");
  });

const publicReturnPeer = "app/src/main/kotlin/fixture/OtherKotlin.kt";
const publicReturnInferredSource = publicReturnSources[publicReturnKotlin]
  .replace("publicScore(value: Int): Int =", "publicScore(value: Int) =");
const publicReturnPeerSource = [
  "package fixture",
  'private fun label(value: Int): String = "int:$value"',
  'private fun label(value: Long): String = "long:$value"',
  "fun fromOtherKotlin(): String = label(/* 😀 */ publicScore(value = 21))",
  "",
].join("\n");

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public Kotlin return used in other files",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        ...publicReturnSources,
        [publicReturnKotlin]: publicReturnInferredSource,
        [publicReturnPeer]: publicReturnPeerSource,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person approves the public return type change and can Undo every caller file",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "widen");
  });

function publicReturnNarrowSource(gradle: boolean) {
  const annotation = gradle ? "" : ": Long";
  return publicReturnSources[publicReturnKotlin].replace(
    "fun publicScore(value: Int): Int = value * 2",
    `fun publicScore(value: Int)${annotation} = value.toLong() * 2`,
  );
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public Long result used in other files",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        ...publicReturnSources,
        [publicReturnKotlin]: publicReturnNarrowSource(buildTool === "Gradle"),
        [publicReturnPeer]: publicReturnPeerSource,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person approves checked narrowing and can Undo every caller file",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "narrow");
  });

function publicBlockReturnFixture(narrowing: boolean) {
  const originalType = narrowing ? "Long" : "Int";
  const targetType = narrowing ? "Int" : "Long";
  const receiver = narrowing ? ".toLong()" : "";
  const first = `value${receiver} * 2`;
  const last = `local(value)${receiver} * 2`;
  const body = [
    `fun publicScore(value: Int): ${originalType} {`,
    "    fun local(input: Int): Int { return input }",
    `    if (value < 0) return /* preserve */ ${first}`,
    "    run {",
    `        if (value == 7) return ${first}`,
    "        return@run",
    "    }",
    `    return ${last}`,
    "}",
  ].join("\n");
  const convert = (value: string) => narrowing ? `java.lang.Math.toIntExact(${value})` : `(${value}).toLong()`;
  const converted = body.replace(`: ${originalType} {`, `: ${targetType} {`)
    .replace(`return /* preserve */ ${first}`, `return /* preserve */ ${convert(first)}`)
    .replace(`if (value == 7) return ${first}`, `if (value == 7) return ${convert(first)}`)
    .replace(`return ${last}`, `return ${convert(last)}`);
  const saved = publicReturnSources[publicReturnKotlin].replace("fun publicScore(value: Int): Int = value * 2", body);
  return { saved, expected: saved.replace(body, converted) };
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public Kotlin function and multiple return targets",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        ...publicReturnSources,
        [publicReturnKotlin]: publicBlockReturnFixture(buildTool === "Gradle").saved,
        [publicReturnPeer]: publicReturnPeerSource,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews the public return type change and preserves the local and labeled returns",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "block");
  });

function publicExtensionReturnFixture(narrowing: boolean) {
  const receiver = narrowing ? "Int" : "String";
  const literal = narrowing ? "1" : '"x"';
  const expression = narrowing ? "this.toLong() + value" : "length + value";
  const header = `fun ${receiver}.publicScore(value: Int)`;
  const signature = `${header}: ${narrowing ? "Long" : "Int"} = ${expression}`;
  const converted = narrowing ? `${header}: Int = java.lang.Math.toIntExact(${expression})`
    : `${header}: Long = (${expression}).toLong()`;
  const kotlinCall = "receiver().publicScore(41)";
  const peerCall = `${literal}.publicScore(value = 41)`;
  const javaCall = `PublicScoresKt.publicScore(${literal}, 41)`;
  const kotlin = publicReturnSources[publicReturnKotlin]
    .replace("fun publicScore(value: Int): Int = value * 2", [
      "private var receiverReads = 0",
      `private fun receiver(): ${receiver} { receiverReads += 1; return ${literal} }`,
      signature,
    ].join("\n"))
    .replace("/* 😀 */ publicScore(21)", `/* 😀 */ ${kotlinCall}`)
    .replace('label(/* 😀 */ receiver().publicScore(41))', 'label(/* 😀 */ receiver().publicScore(41)) + ":" + receiverReads');
  const peer = publicReturnPeerSource.replace("/* 😀 */ publicScore(value = 21)", `/* 😀 */ ${peerCall}`);
  const java = publicReturnSources[publicReturnJava].replace("PublicScoresKt.publicScore(21)", javaCall);
  return {
    kotlin, peer, java, kotlinCall, peerCall, javaCall,
    converted: kotlin.replace(signature, converted),
    declarationAnchor: `fun ${receiver}.publicScore`,
    callerAnchor: `/* 😀 */ ${literal}.publicScore`,
  };
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public Kotlin extension called from Kotlin and Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    const fixture = publicExtensionReturnFixture(buildTool === "Gradle");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        [publicReturnKotlin]: fixture.kotlin,
        [publicReturnPeer]: fixture.peer,
        [publicReturnJava]: fixture.java,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews the public return type change and preserves the extension receiver and callers",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "extension");
  });

function publicMemberReturnFixture(narrowing: boolean) {
  const expression = narrowing ? "value.toLong() * 2" : "value * 2";
  const header = "public fun publicScore(value: Int)";
  const signature = `${header}: ${narrowing ? "Long" : "Int"} = ${expression}`;
  const converted = narrowing ? `${header}: Int = java.lang.Math.toIntExact(${expression})`
    : `${header}: Long = (${expression}).toLong()`;
  const kotlinCall = "receiver().publicScore(21)";
  const peerCall = "ScoreBox().publicScore(value = 21)";
  const javaCall = "box.publicScore(21)";
  const kotlin = publicReturnSources[publicReturnKotlin]
    .replace("fun publicScore(value: Int): Int = value * 2", [
      "class ScoreBox {",
      `    ${signature}`,
      "    fun publicScore(text: String): Int = text.length",
      "}",
      "class OtherScoreBox { fun publicScore(value: Int): Int = value * 3 }",
      "private var receiverReads = 0",
      "private fun receiver(): ScoreBox { receiverReads += 1; return ScoreBox() }",
    ].join("\n"))
    .replace("/* 😀 */ publicScore(21)", `/* 😀 */ ${kotlinCall}`)
    .replace('label(/* 😀 */ receiver().publicScore(21))',
      'label(/* 😀 */ receiver().publicScore(21)) + ":" + ScoreBox().publicScore("box") + ":" + OtherScoreBox().publicScore(21) + ":" + receiverReads');
  const peer = publicReturnPeerSource.replace("/* 😀 */ publicScore(value = 21)", `/* 😀 */ ${peerCall}`);
  const java = publicReturnSources[publicReturnJava]
    .replace("public class ReturnCaller {", "public class ReturnCaller {\n    private static final ScoreBox box = new ScoreBox();")
    .replace("PublicScoresKt.publicScore(21));", `${javaCall}) + ":" + box.publicScore("box") + ":" + new OtherScoreBox().publicScore(21);`);
  return {
    kotlin, peer, java, kotlinCall, peerCall, javaCall,
    converted: kotlin.replace(signature, converted),
    declarationAnchor: "public fun publicScore",
    callerAnchor: "/* 😀 */ ScoreBox().publicScore",
  };
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public final Kotlin method called from Kotlin and Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    const fixture = publicMemberReturnFixture(buildTool === "Gradle");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        [publicReturnKotlin]: fixture.kotlin,
        [publicReturnPeer]: fixture.peer,
        [publicReturnJava]: fixture.java,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews the public return type change and preserves the other methods and callers",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "member");
  });

function publicJvmNameReturnFixture(narrowing: boolean) {
  const expression = narrowing ? "value.toLong() * 2" : "value * 2";
  const header = "public fun publicScore(value: Int)";
  const signature = `${header}: ${narrowing ? "Long" : "Int"} = ${expression}`;
  const converted = narrowing ? `${header}: Int = java.lang.Math.toIntExact(${expression})`
    : `${header}: Long = (${expression}).toLong()`;
  const kotlin = publicReturnSources[publicReturnKotlin].replace("fun publicScore(value: Int): Int = value * 2", [
    '@JvmName("scoreForJava")',
    signature,
    '@JvmName("scoreForJava")',
    "fun publicScore(text: String): Int = text.length",
  ].join("\n"));
  const javaCall = "PublicScoresKt.scoreForJava(21)";
  const java = publicReturnSources[publicReturnJava].replace("PublicScoresKt.publicScore(21));",
    `${javaCall}) + ":" + PublicScoresKt.scoreForJava("box");`);
  return {
    kotlin, java, peer: publicReturnPeerSource,
    kotlinCall: "publicScore(21)", peerCall: "publicScore(value = 21)", javaCall,
    converted: kotlin.replace(signature, converted),
    declarationAnchor: "public fun publicScore",
    callerAnchor: "/* 😀 */ publicScore",
  };
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public Kotlin function named separately for Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    const fixture = publicJvmNameReturnFixture(buildTool === "Gradle");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        [publicReturnKotlin]: fixture.kotlin,
        [publicReturnPeer]: fixture.peer,
        [publicReturnJava]: fixture.java,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews the public return type change and preserves both the Kotlin and JVM names",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "jvm-name");
  });

function publicSuspendReturnFixture(narrowing: boolean, downstream = false) {
  const expression = narrowing ? "readLater(value).toLong() * 2" : "readLater(value) * 2";
  const header = "public suspend fun publicScore(value: Int)";
  const signature = `${header}: ${narrowing ? "Long" : "Int"} = ${expression}`;
  const converted = narrowing ? `${header}: Int = java.lang.Math.toIntExact(${expression})`
    : `${header}: Long = (${expression}).toLong()`;
  const kotlin = publicReturnSources[publicReturnKotlin]
    .replace("fun publicScore(value: Int): Int = value * 2", [
      "import kotlin.coroutines.resume",
      "import kotlin.coroutines.suspendCoroutine",
      "private val pending = java.util.ArrayDeque<() -> Unit>()",
      "fun resumePending() { pending.removeFirst().invoke() }",
      "private suspend fun readLater(value: Int): Int = suspendCoroutine { next ->",
      "    pending.addLast { next.resume(value) }",
      "}",
      signature,
      "suspend fun publicScore(text: String): Int = text.length",
    ].join("\n"))
    .replace("fun fromKotlin()", "suspend fun fromKotlin()")
    .replace("label(/* 😀 */ publicScore(21))", 'label(/* 😀 */ publicScore(21)) + ":" + publicScore("box")' +
      (downstream ? "" : ' + ":" + ReturnCaller.tag()'));
  return {
    kotlin,
    java: 'package fixture;\npublic class ReturnCaller {\n    public static String tag() { return "java"; }\n}\n',
    peer: publicReturnPeerSource.replace("fun fromOtherKotlin()", "suspend fun fromOtherKotlin()"),
    kotlinCall: "publicScore(21)", peerCall: "publicScore(value = 21)", javaCall: "ReturnCaller.tag()",
    converted: kotlin.replace(signature, converted), declarationAnchor: "public suspend fun publicScore",
    callerAnchor: "/* 😀 */ publicScore",
  };
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public suspend result used in Kotlin",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    const fixture = publicSuspendReturnFixture(buildTool === "Gradle");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        [publicReturnKotlin]: fixture.kotlin,
        [publicReturnPeer]: fixture.peer,
        [publicReturnJava]: fixture.java,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews the public suspend return type change and can Undo both Kotlin files",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "suspend");
  });

function publicNullableReturnFixture(narrowing: boolean) {
  const originalType = narrowing ? "Long?" : "Int?";
  const targetType = narrowing ? "Int?" : "Long?";
  const operand = narrowing ? "value.toLong() * 2" : "value * 2";
  const declaration = `public fun publicScore(value: Int): ${originalType} = sample(value)`;
  const result = narrowing ? "java.lang.Math.toIntExact(result)" : "result.toLong()";
  const converted = `public fun publicScore(value: Int): ${targetType} = (sample(value))?.let { result -> ${result} }`;
  const nullableLabels = (text: string) => text.replace("label(value: Int)", "label(value: Int?)")
    .replace("label(value: Long)", "label(value: Long?)");
  const kotlin = nullableLabels(publicReturnSources[publicReturnKotlin])
    .replace("fun publicScore(value: Int): Int = value * 2", [
      `private fun sample(value: Int): ${originalType} = if (value == 0) null else ${operand}`,
      declaration,
    ].join("\n"));
  const java = publicReturnSources[publicReturnJava].replace("label(int value)", "label(Integer value)")
    .replace("label(long value)", "label(Long value)");
  return {
    kotlin, java, peer: nullableLabels(publicReturnPeerSource),
    kotlinCall: "publicScore(21)", peerCall: "publicScore(value = 21)", javaCall: "PublicScoresKt.publicScore(21)",
    converted: kotlin.replace(declaration, converted),
    declarationAnchor: "public fun publicScore", callerAnchor: "/* 😀 */ publicScore",
  };
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a nullable public Kotlin result used in Kotlin and Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    const fixture = publicNullableReturnFixture(buildTool === "Gradle");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: {
        [publicReturnKotlin]: fixture.kotlin,
        [publicReturnPeer]: fixture.peer,
        [publicReturnJava]: fixture.java,
      },
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("the person reviews the public return type change and preserves nullable callers",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "nullable");
  });

const publicReturnLibrary = "lib/src/main/kotlin/fixture/PublicScores.kt";
const prerequisiteKotlin = "base/src/main/kotlin/numbers/Numbers.kt";
const prerequisiteJava = "base/src/main/java/numbers/Arithmetic.java";
const bridgeKotlin = "bridge/src/main/kotlin/bridge/BridgeCaller.kt";
const bridgeKotlinSource = "package bridge\nimport fixture.publicScore\nfun libraryScore(): Int = publicScore(21)\n";

function publicPrerequisiteReturnFixture(narrowing: boolean) {
  const helper = narrowing ? "scaleLong" : "scaleInt";
  const expression = `${helper}(value)`;
  const kotlin = (narrowing ? publicReturnNarrowSource(false) : publicReturnSources[publicReturnKotlin])
    .replace("package fixture\n", `package fixture\n\nimport numbers.${helper}\n`)
    .replace(narrowing ? "value.toLong() * 2" : "value * 2", expression);
  return {
    kotlin,
    converted: narrowing
      ? kotlin.replace(`: Long = ${expression}`, `: Int = java.lang.Math.toIntExact(${expression})`)
      : kotlin.replace(`: Int = ${expression}`, `: Long = (${expression}).toLong()`),
    peer: publicReturnPeerSource,
    java: publicReturnSources[publicReturnJava],
    kotlinCall: "publicScore(21)", peerCall: "publicScore(value = 21)", javaCall: "PublicScoresKt.publicScore(21)",
    declarationAnchor: "fun publicScore", callerAnchor: "/* 😀 */ publicScore",
  };
}

function publicReturnFromJavaFixture(narrowing: boolean, usesPrerequisite = false) {
  const helper = narrowing ? "scaleLong" : "scaleInt";
  const expression = usesPrerequisite ? `${helper}(value)` : narrowing ? "value.toLong() * 2" : "value * 2";
  const signature = `fun publicScore(value: Int): ${narrowing ? "Long" : "Int"} = ${expression}`;
  const converted = narrowing ? `fun publicScore(value: Int): Int = java.lang.Math.toIntExact(${expression})`
    : `fun publicScore(value: Int): Long = (${expression}).toLong()`;
  const kotlin = publicReturnSources[publicReturnKotlin]
    .replace("package fixture\n", usesPrerequisite ? `package fixture\n\nimport numbers.${helper}\n` : "package fixture\n")
    .replace("fun publicScore(value: Int): Int = value * 2", `${signature}\nfun publicScore(value: String): Int = value.length`);
  const javaCall = "PublicScoresKt.publicScore(21)";
  const java = publicReturnSources[publicReturnJava].replace(`${javaCall});`,
    `${javaCall}) + ":" + PublicScoresKt.publicScore("box");`);
  return { kotlin, java, peer: publicReturnPeerSource, converted: kotlin.replace(signature, converted), javaCall };
}

async function prepareDownstreamReturn(
  world: StoryWorld, buildTool: string,
  kind: "ordinary" | "nullable" | "extension" | "jvm-name" | "member" | "suspend" | "prerequisite" | "java-call" | "transitive-java" | "jvm-name-java-call",
) {
  assert(buildTool === "Gradle" || buildTool === "Maven");
  const repository = buildTool === "Gradle" ? gradleInputs().repository : undefined;
  const defaults = testUsageProjectFiles(repository);
  const sources: Record<string, string> = repository ? {
    "settings.gradle": defaults["settings.gradle"]!.replace("include('app')", "include('lib', 'app')"),
    "lib/build.gradle": defaults["app/build.gradle"]!,
    "app/build.gradle": defaults["app/build.gradle"]! + "\ndependencies { implementation project(':lib') }\n",
  } : {
    "pom.xml": defaults["pom.xml"]!.replace("<module>app</module>", "<module>lib</module><module>app</module>"),
    "lib/pom.xml": defaults["app/pom.xml"]!.replace("<artifactId>app</artifactId>", "<artifactId>lib</artifactId>"),
    "app/pom.xml": defaults["app/pom.xml"]!.replace("<dependencies>",
      "<dependencies><dependency><groupId>ide.mixed</groupId><artifactId>lib</artifactId><version>1.0</version></dependency>"),
  };
  const narrowing = buildTool === "Gradle";
  const usesPrerequisite = kind === "prerequisite" || (kind === "transitive-java" && narrowing);
  if (usesPrerequisite) {
    if (repository) {
      sources["settings.gradle"] = sources["settings.gradle"]!.replace("include('lib', 'app')", "include('base', 'lib', 'app')");
      sources["base/build.gradle"] = defaults["app/build.gradle"]!;
      sources["lib/build.gradle"] += "\ndependencies { implementation project(':base') }\n";
    } else {
      sources["pom.xml"] = sources["pom.xml"]!.replace("<module>lib</module>", "<module>base</module><module>lib</module>");
      sources["base/pom.xml"] = defaults["app/pom.xml"]!.replace("<artifactId>app</artifactId>", "<artifactId>base</artifactId>");
      sources["lib/pom.xml"] = sources["lib/pom.xml"]!.replace("<dependencies>",
        "<dependencies><dependency><groupId>ide.mixed</groupId><artifactId>base</artifactId><version>1.0</version></dependency>");
    }
    sources[prerequisiteKotlin] = "package numbers\nfun scaleInt(value: Int): Int = Arithmetic.twiceInt(value)\n" +
      "fun scaleLong(value: Int): Long = Arithmetic.twiceLong(value)\n";
    sources[prerequisiteJava] = "package numbers;\npublic final class Arithmetic {\n" +
      "    public static int twiceInt(int value) { return value * 2; }\n" +
      "    public static long twiceLong(int value) { return ((long) value) * 2; }\n}\n";
  }
  if ((kind === "transitive-java" || kind === "jvm-name-java-call") && !narrowing) {
    sources["pom.xml"] = sources["pom.xml"]!.replace("<module>app</module>", "<module>bridge</module><module>app</module>");
    sources["bridge/pom.xml"] = sources["app/pom.xml"]!.replace("<artifactId>app</artifactId>", "<artifactId>bridge</artifactId>");
    sources["app/pom.xml"] = sources["app/pom.xml"]!.replace("<artifactId>lib</artifactId>", "<artifactId>bridge</artifactId>");
    sources[bridgeKotlin] = bridgeKotlinSource;
  }
  const fixture = kind === "extension" ? publicExtensionReturnFixture(narrowing)
    : kind === "java-call" || kind === "transitive-java" ? publicReturnFromJavaFixture(narrowing, usesPrerequisite)
    : kind === "prerequisite" ? publicPrerequisiteReturnFixture(narrowing)
    : kind === "suspend" ? publicSuspendReturnFixture(narrowing, true)
    : kind === "member" ? publicMemberReturnFixture(narrowing)
    : kind === "jvm-name" || kind === "jvm-name-java-call" ? publicJvmNameReturnFixture(narrowing)
    : kind === "nullable" ? publicNullableReturnFixture(narrowing) : undefined;
  await prepare(world, { testBuildState: "cold", discoverRuntimeFromPath: true, gradleRepository: repository,
    additionalSources: {
      ...sources,
      [publicReturnLibrary]: fixture?.kotlin ??
        (narrowing ? publicReturnNarrowSource(false) : publicReturnSources[publicReturnKotlin]),
      [publicReturnPeer]: fixture?.peer ?? publicReturnPeerSource,
      [publicReturnJava]: fixture?.java ?? publicReturnSources[publicReturnJava],
    } });
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public library function called from the app",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "ordinary");
  });

Then<StoryWorld>("the person reviews the public return type change and can Undo the library and app files together",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a nullable public library result used in the app",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "nullable");
  });

Then<StoryWorld>("the person reviews the nullable conversion and can Undo the library and app files together",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-nullable");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public library extension called from the app",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "extension");
  });

Then<StoryWorld>("the person reviews the library extension result and can Undo the library and app files together",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-extension");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public library function named separately for Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "jvm-name");
  });

Then<StoryWorld>("the person reviews the library return type change and preserves both names across modules",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-jvm-name");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public library method called from the app",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "member");
  });

Then<StoryWorld>("the person reviews the library method result and can Undo the library and app files together",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-member");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a public library suspend function called from the app",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "suspend");
  });

Then<StoryWorld>("the person reviews the suspend result and can Undo the library and app Kotlin files together",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-suspend");
  });

Then<StoryWorld>("the person starts the return type review from the app call and can Undo all edits",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-call");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project where the library needs an upstream module",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "prerequisite");
  });

Then<StoryWorld>("the person reviews the library return type and can Undo while preserving its upstream dependency",
  { timeout: 375_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-prerequisite");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project to review a Kotlin return type from a Java call",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    if (buildTool === "Gradle") {
      await prepareDownstreamReturn(this, buildTool, "java-call");
      return;
    }
    const fixture = publicReturnFromJavaFixture(false);
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true, additionalSources: {
      [publicReturnKotlin]: fixture.kotlin,
      [publicReturnPeer]: fixture.peer,
      [publicReturnJava]: fixture.java,
    } });
  });

Then<StoryWorld>("the person resolves the Java call and can Apply and Undo the Kotlin return type change",
  { timeout: 450_000 }, async function () {
    await verifyPublicReturnReview(this, session(this).buildTool === "gradle" ? "downstream-java-call" : "java-call");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project to review a Java call through a three-module graph",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "transitive-java");
  });

Then<StoryWorld>("the person resolves the Java call and can Apply and Undo the Kotlin return type change across the graph",
  { timeout: 525_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-transitive-java");
  });

Then<StoryWorld>("the person starts the Kotlin return type review at the annotated JVM name in Java",
  { timeout: 450_000 }, async function () {
    await verifyPublicReturnReview(this, "jvm-name-java-call");
  });

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a library function named separately for Java",
  { timeout: 60_000 }, async function (buildTool: string) {
    await prepareDownstreamReturn(this, buildTool, "jvm-name-java-call");
  });

Then<StoryWorld>("the person starts the library return type review at the annotated JVM name in Java",
  { timeout: 525_000 }, async function () {
    await verifyPublicReturnReview(this, "downstream-jvm-name-java-call");
  });

async function verifyPublicReturnReview(
  world: StoryWorld,
  variant: "same-file" | "widen" | "narrow" | "block" | "extension" | "member" | "jvm-name" | "suspend" | "nullable"
    | "downstream" | "downstream-nullable" | "downstream-extension" | "downstream-jvm-name" | "downstream-member"
    | "downstream-suspend" | "downstream-call" | "downstream-prerequisite" | "java-call" | "downstream-java-call"
    | "downstream-transitive-java" | "jvm-name-java-call" | "downstream-jvm-name-java-call",
) {
  const { app, lease, buildTool } = session(world);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const multifile = variant !== "same-file";
  const suspending = variant === "suspend" || variant === "downstream-suspend";
  const nullable = variant === "nullable" || variant === "downstream-nullable";
  const prerequisite = variant === "downstream-prerequisite";
  const transitiveJava = variant === "downstream-transitive-java";
  const downstreamNamedFromJava = variant === "downstream-jvm-name-java-call";
  const namedFromJava = variant === "jvm-name-java-call" || downstreamNamedFromJava;
  const fromJava = variant === "java-call" || variant === "downstream-java-call" || transitiveJava || namedFromJava;
  const downstream = variant.startsWith("downstream");
  const mixedDirection = variant === "block" || variant === "extension" || variant === "member" ||
    variant === "jvm-name" || namedFromJava || suspending || nullable || downstream;
  const narrowing = variant === "narrow" || (mixedDirection && buildTool === "gradle");
  const block = variant === "block" ? publicBlockReturnFixture(narrowing) : undefined;
  const callers = variant === "extension" || variant === "downstream-extension" ? publicExtensionReturnFixture(narrowing)
    : namedFromJava ? publicJvmNameReturnFixture(narrowing)
    : fromJava ? { ...publicReturnFromJavaFixture(narrowing, transitiveJava && narrowing),
        kotlinCall: "publicScore(21)", peerCall: "publicScore(value = 21)",
        callerAnchor: "/* 😀 */ publicScore", declarationAnchor: "fun publicScore" }
    : prerequisite ? publicPrerequisiteReturnFixture(narrowing)
    : variant === "member" || variant === "downstream-member" ? publicMemberReturnFixture(narrowing)
    : variant === "jvm-name" || variant === "downstream-jvm-name" ? publicJvmNameReturnFixture(narrowing)
    : suspending ? publicSuspendReturnFixture(narrowing, downstream)
    : nullable ? publicNullableReturnFixture(narrowing) : undefined;
  const kotlin = callers?.kotlin ?? block?.saved ?? (narrowing ? publicReturnNarrowSource(!downstream && buildTool === "gradle")
    : multifile && !downstream ? publicReturnInferredSource : publicReturnSources[publicReturnKotlin]);
  const java = callers?.java ?? publicReturnSources[publicReturnJava];
  const peer = callers?.peer ?? publicReturnPeerSource;
  const kotlinCall = callers?.kotlinCall ?? "publicScore(21)";
  const peerCall = callers?.peerCall ?? "publicScore(value = 21)";
  const javaCall = callers?.javaCall ?? "PublicScoresKt.publicScore(21)";
  const adaptedCall = (call: string) => {
    if (nullable) {
      const conversion = narrowing ? "widenedResult.toLong()" : "java.lang.Math.toIntExact(widenedResult)";
      return `(${call})?.let { widenedResult -> ${conversion} }`;
    }
    return narrowing ? `(${call}).toLong()` : `java.lang.Math.toIntExact(${call})`;
  };
  const javaCaller = nullable
    ? `java.util.Optional.ofNullable(${javaCall})${narrowing
      ? ".<java.lang.Long>map(java.lang.Integer::longValue)" : ".<java.lang.Integer>map(java.lang.Math::toIntExact)"}.orElse(null)`
    : narrowing ? `((long) ${javaCall})` : `java.lang.Math.toIntExact(${javaCall})`;
  const kotlinExpected = (callers?.converted ?? block?.expected ?? (narrowing
    ? kotlin.replace(/publicScore\(value: Int\)(?:: Long)? = value\.toLong\(\) \* 2/u,
      "publicScore(value: Int): Int = java.lang.Math.toIntExact(value.toLong() * 2)")
    : kotlin.replace(/publicScore\(value: Int\)(?:: Int)? = value \* 2/u,
      "publicScore(value: Int): Long = (value * 2).toLong()")))
    .replace(`/* 😀 */ ${kotlinCall}`, `/* 😀 */ ${adaptedCall(kotlinCall)}`);
  const javaExpected = suspending ? java : java.replace(`/* 😀 */ ${javaCall}`, `/* 😀 */ ${javaCaller}`);
  const kotlinPath = downstream ? publicReturnLibrary : publicReturnKotlin;
  const kotlinDisk = path.join(lease.paths.workspace, kotlinPath);
  const javaDisk = path.join(lease.paths.workspace, publicReturnJava);
  const peerDisk = path.join(lease.paths.workspace, publicReturnPeer);
  const peerExpected = peer.replace(`/* 😀 */ ${peerCall}`, `/* 😀 */ ${adaptedCall(peerCall)}`);
  const downstreamCall = variant === "downstream-call" || prerequisite && buildTool === "gradle";
  const anchorIsPeer = !fromJava && (downstreamCall || multifile && buildTool === "gradle" && !downstream);
  const prerequisiteFiles = prerequisite || (transitiveJava && narrowing) ? await Promise.all([prerequisiteKotlin, prerequisiteJava].map(async (relative) => {
    const diskPath = path.join(lease.paths.workspace, relative);
    return { diskPath, saved: await readFile(diskPath) };
  })) : [];
  const bridgeDisk = (transitiveJava || downstreamNamedFromJava) && !narrowing ? path.join(lease.paths.workspace, bridgeKotlin) : undefined;
  const anchor = anchorIsPeer ? publicReturnPeer : kotlinPath;
  if (fromJava) {
    const command = "Review Kotlin Return Type at Java Call";
    await openSavedKotlinFixture(editor, publicReturnJava, java);
    await selectKotlinNavigationName(app, "return label", publicReturnJava);
    await runKotlinEditorCommand(app, publicReturnJava, command);
    await browser.$('span[role="alert"]*=Place the cursor on a verified Java call').waitForDisplayed({ timeout: 95_000 });
    await editor.assertBuffer(publicReturnJava, java);
    const javaCallName = javaCall.slice(0, javaCall.indexOf("("));
    await selectKotlinNavigationName(app, `/* 😀 */ ${javaCallName}`, publicReturnJava);
    await runKotlinEditorCommand(app, publicReturnJava, command);
  } else {
    await openSavedKotlinFixture(editor, anchor, anchorIsPeer ? peer : kotlin);
    await selectKotlinNavigationName(app, downstreamCall || buildTool === "gradle" ? (variant === "downstream-extension" || variant === "downstream-member"
      ? "/* 😀 */ receiver().publicScore" : (callers?.callerAnchor ?? "/* 😀 */ publicScore"))
      : (callers?.declarationAnchor ?? "fun publicScore"), anchor);
    await browser.$("button=Review Kotlin Return Type").click();
  }
  const review = browser.$('dialog[open][aria-labelledby]');
  await review.waitForDisplayed({ timeout: 95_000 });
  if (fromJava) await editor.assertBuffer(kotlinPath, kotlin);
  if (narrowing) await review.$("select").selectByAttribute("value", "Int");
  await review.$("button=Preview").click();
  const error = review.$('[role="alert"]');
  await error.waitForDisplayed({ timeout: 95_000 });
  assert.match(await error.getText(), /Approve the public JVM signature change/u);
  assert.equal(await readFile(kotlinDisk, "utf8"), kotlin);
  assert.equal(await readFile(javaDisk, "utf8"), java);
  if (multifile) assert.equal(await readFile(peerDisk, "utf8"), peer);
  await review.$('input[type="checkbox"]').click();
  await review.$("button=Preview").click();
  const diff = review.$('section[aria-label="Kotlin edit preview"] pre');
  await browser.waitUntil(async () => {
    if (await error.isDisplayed()) throw new Error(await error.getText());
    return await diff.isDisplayed();
  }, { timeout: 95_000 });
  const renderedDiff = await diff.getText();
  assert(renderedDiff.includes(suspending ? adaptedCall(peerCall) : javaCaller));
  const warnings = await review.$('[aria-label="Preview warnings"]').getText();
  assert.match(warnings, /External callers may need to be updated/u);
  if (nullable) assert.match(warnings, /A null result stays null/u);
  if (suspending) {
    assert.match(warnings, /The public Kotlin result changes/u);
    assert.doesNotMatch(warnings, /The public JVM descriptor changes/u);
  }
  if (narrowing) assert.match(warnings, /throws ArithmeticException if a return value is outside the Int range/u);
  await review.$("button=Apply").click();
  await review.waitForExist({ reverse: true, timeout: 95_000 });
  assert.equal(await readFile(kotlinDisk, "utf8"), kotlinExpected);
  assert.equal(await readFile(javaDisk, "utf8"), javaExpected);
  if (multifile) assert.equal(await readFile(peerDisk, "utf8"), peerExpected);
  if (bridgeDisk) assert.equal(await readFile(bridgeDisk, "utf8"), bridgeKotlinSource.replace(kotlinCall, adaptedCall(kotlinCall)));
  for (const { diskPath, saved } of prerequisiteFiles) assert.deepEqual(await readFile(diskPath), saved);
  await editor.assertBuffer(anchor, anchorIsPeer ? peerExpected : kotlinExpected);
  if (fromJava) {
    await editor.tab(publicReturnJava).click();
    await editor.assertBuffer(publicReturnJava, javaExpected);
  }
  const undo = browser.$("button=Undo Kotlin Return Type Change");
  await undo.waitForEnabled();
  await undo.click();
  await undo.waitForExist({ reverse: true, timeout: 95_000 });
  assert.equal(await readFile(kotlinDisk, "utf8"), kotlin);
  assert.equal(await readFile(javaDisk, "utf8"), java);
  if (multifile) assert.equal(await readFile(peerDisk, "utf8"), peer);
  if (bridgeDisk) assert.equal(await readFile(bridgeDisk, "utf8"), bridgeKotlinSource);
  for (const { diskPath, saved } of prerequisiteFiles) assert.deepEqual(await readFile(diskPath), saved);
  if (fromJava) {
    await editor.assertBuffer(publicReturnJava, java);
    await editor.tab(anchor).click();
  }
  await editor.assertBuffer(anchor, anchorIsPeer ? peer : kotlin);
  await app.closeNativeWindow();
  await app.assertExited();
}

async function verifyReturnTypeReview(
  world: StoryWorld, fixtures: (ReturnType<typeof returnReviewFixtures>[number] & { declaration?: string })[],
  targetType: "Int" | "Long" = "Long",
) {
  const { app, lease, buildTool } = session(world);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  for (const [index, { file, saved, expected, selection, widenedBody, declaration }] of fixtures.entries()) {
    const onDisk = path.join(lease.paths.workspace, file);
    const assertBuffer = async (text: string) => {
      if (!declaration) return editor.assertBuffer(file, text);
      const signature = text === expected ? declaration.replace(targetType === "Int" ? "): Long {" : "): Int {", `): ${targetType} {`) : declaration;
      await browser.waitUntil(async () => {
        const viewport = (await editor.renderedText({ file })).trimEnd();
        return viewport.includes(signature) && text.includes(viewport);
      }, { timeout: 15_000, timeoutMsg: `${file}: the visible editor did not reflect the saved signature` });
    };
    await openSavedKotlinFixture(editor, file, declaration ? undefined : saved);
    if (declaration) await assertBuffer(saved);
    if (index > 0) await loadKotlinClasspath(app, buildTool, file);
    await selectKotlinNavigationName(app, selection, file);
    const openReview = browser.$("button=Review Kotlin Return Type");
    await openReview.waitForEnabled();
    await openReview.click();
    const review = browser.$('dialog[open][aria-labelledby]');
    try {
      await review.waitForDisplayed({ timeout: 25_000 });
    } catch (error) {
      const state = await browser.execute(() => document.body.innerText.split("\n").filter(line =>
        /Kotlin|Synchroniz|No commands|compiler|JDK/i.test(line)).slice(-22).join("\n"));
      throw new Error(`${file}: ${state}`, { cause: error });
    }
    if (targetType === "Int") await review.$("select").selectByAttribute("value", "Int");
    await review.$("button=Preview").click();
    const diff = review.$('section[aria-label="Kotlin edit preview"] pre');
    const error = review.$('[role="alert"]');
    await browser.waitUntil(async () => {
      if (await error.isDisplayed()) throw new Error(await error.getText());
      return await diff.isDisplayed();
    }, { timeout: 95_000, timeoutMsg: `${file}: return type preview did not open` });
    assert.ok((await diff.getText()).includes(widenedBody));
    assert.match(await review.$('[aria-label="Preview warnings"]').getText(), /ArithmeticException/u);
    assert.equal(await readFile(onDisk, "utf8"), saved);
    await review.$("button=Apply").click();
    await browser.waitUntil(async () => await readFile(onDisk, "utf8") === expected,
      { timeout: 95_000, timeoutMsg: `${file}: applied return type did not reach disk` });
    await review.waitForExist({ reverse: true, timeout: 95_000 });
    await assertBuffer(expected);
    const undo = browser.$("button=Undo Kotlin Return Type Change");
    await undo.waitForEnabled();
    await undo.click();
    await undo.waitForExist({ reverse: true, timeout: 95_000 });
    await browser.waitUntil(async () => await readFile(onDisk, "utf8") === saved,
      { timeout: 95_000, timeoutMsg: `${file}: Undo did not restore the return type` });
    await assertBuffer(saved);
  }
  assert.equal(await readFile(path.join(lease.paths.workspace, testKotlinFile), "utf8"),
    mavenTestSources[testKotlinFile]);
  await app.closeNativeWindow();
  await app.assertExited();
}

const firstParameterArgument = "-2147483648";

function firstParameterFixtures() {
  return (["main", "test"] as const).map(scope => {
    const name = scope === "main" ? "mainScore" : "testScore";
    const saved = [
      "package fixture",
      scope === "main"
        ? `private fun ${name}(\n): String = "42"`
        : `private fun ${name}(): Unit { check(fromJava() == 39) }`,
      `fun ${name}Answer() { /* 😀 */ ${name}(); ${name}(/* keep comment */) }`,
      "",
    ].join("\n");
    const expected = saved
      .replace(`private fun ${name}(`, `private fun ${name}(extra: Int`)
      .replace(`${name}();`, `${name}(${firstParameterArgument});`)
      .replace(`${name}(/*`, `${name}(${firstParameterArgument}/*`);
    const filename = scope === "main" ? "MainFirstParameter.kt" : "TestFirstParameter.kt";
    const file = `app/src/${scope}/kotlin/fixture/${filename}`;
    const selection = scope === "main" ? `private fun ${name}` : `/* 😀 */ ${name}`;
    return { file, saved, expected, selection, name };
  });
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with parameterless Kotlin functions",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(firstParameterFixtures().map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Add Parameter inserts the first parameter and Undo restores the file in production and test sources",
  { timeout: 480_000 }, async function () {
    const { app, lease, buildTool } = session(this);
    const browser = app.browser();
    const editor = new NativeEditorSurface(app);
    for (const [index, { file, saved, expected, selection, name }] of firstParameterFixtures().entries()) {
      const onDisk = path.join(lease.paths.workspace, file);
      await openSavedKotlinFixture(editor, file, saved);
      if (index > 0) await loadKotlinClasspath(app, buildTool, file);
      await selectKotlinNavigationName(app, selection, file);
      const openReview = browser.$("button=Review Kotlin Add Parameter");
      await openReview.waitForEnabled();
      await openReview.click();
      const review = browser.$('dialog[open][aria-labelledby]');
      const error = review.$('[role="alert"]');
      const message = review.$("p=No existing parameters.");
      await browser.waitUntil(async () => {
        if (await error.isDisplayed()) throw new Error(await error.getText());
        return await message.isDisplayed();
      }, { timeout: 95_000, timeoutMsg: `${file}: empty signature was not displayed` });
      await review.$('input[required][maxlength="128"]').setValue("extra");
      await review.$('input[required][maxlength="11"]').setValue(firstParameterArgument);
      await review.$("button=Preview").click();
      const diff = review.$('section[aria-label="Kotlin edit preview"] pre');
      await browser.waitUntil(async () => {
        if (await error.isDisplayed()) throw new Error(await error.getText());
        return await diff.isDisplayed();
      }, { timeout: 95_000, timeoutMsg: `${file}: add-parameter preview was not displayed` });
      const preview = await diff.getText();
      assert.ok(preview.includes(`fun ${name}(extra: Int`));
      assert.ok(preview.includes(`${name}(${firstParameterArgument}/* keep comment */)`));
      assert.equal(await readFile(onDisk, "utf8"), saved);
      await review.$("button=Apply").click();
      await browser.waitUntil(async () => await readFile(onDisk, "utf8") === expected,
        { timeout: 95_000, timeoutMsg: `${file}: applied signature did not reach disk` });
      await review.waitForExist({ reverse: true, timeout: 95_000 });
      await editor.assertBuffer(file, expected);
      const undo = browser.$("button=Undo Kotlin Add Parameter");
      await undo.waitForEnabled();
      await undo.click();
      await undo.waitForExist({ reverse: true, timeout: 95_000 });
      await browser.waitUntil(async () => await readFile(onDisk, "utf8") === saved,
        { timeout: 95_000, timeoutMsg: `${file}: Undo did not restore the signature` });
      await editor.assertBuffer(file, saved);
    }
    assert.equal(await readFile(path.join(lease.paths.workspace, testKotlinFile), "utf8"),
      mavenTestSources[testKotlinFile]);
    await app.closeNativeWindow();
    await app.assertExited();
  });

function lastParameterFixtures() {
  return (["main", "test"] as const).map(scope => {
    const name = scope === "main" ? "mainScore" : "testScore";
    const parameters = scope === "main" ? "(\n    ignored: Int = 7,\n)" : "(ignored: Int = 7)";
    const saved = [
      "package fixture",
      `private fun ${name}${parameters}: ${scope === "main" ? 'String = "42"' : "Unit { check(fromJava() == 39) }"}`,
      `fun ${name}Answer() { /* 😀 */ ${name}(43); ${name}(ignored = 5, /* keep comment */); ${name}(/* omitted */) }`,
      "",
    ].join("\n");
    const expected = saved
      .replace("ignored: Int = 7,", "").replace("ignored: Int = 7", "")
      .replace(`${name}(43)`, `${name}()`)
      .replace(`${name}(ignored = 5, /* keep comment */)`, `${name}( /* keep comment */)`);
    const filename = scope === "main" ? "MainLastParameter.kt" : "TestLastParameter.kt";
    const file = `app/src/${scope}/kotlin/fixture/${filename}`;
    const selection = scope === "main" ? `private fun ${name}` : `/* 😀 */ ${name}`;
    return { file, saved, expected, selection, name };
  });
}

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with a single unused Kotlin parameter",
  { timeout: 60_000 }, async function (buildTool: string) {
    assert(buildTool === "Gradle" || buildTool === "Maven");
    await prepare(this, { testBuildState: "cold", discoverRuntimeFromPath: true,
      additionalSources: Object.fromEntries(lastParameterFixtures().map(({ file, saved }) => [file, saved])),
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

Then<StoryWorld>("Kotlin Remove Parameter leaves an empty signature and Undo restores the file in production and test sources",
  { timeout: 480_000 }, async function () {
    const { app, lease, buildTool } = session(this);
    const browser = app.browser();
    const editor = new NativeEditorSurface(app);
    for (const [index, { file, saved, expected, selection, name }] of lastParameterFixtures().entries()) {
      const onDisk = path.join(lease.paths.workspace, file);
      await openSavedKotlinFixture(editor, file, saved);
      if (index > 0) await loadKotlinClasspath(app, buildTool, file);
      await selectKotlinNavigationName(app, selection, file);
      const openReview = browser.$("button=Review Kotlin Remove Parameter");
      await openReview.waitForEnabled();
      await openReview.click();
      const review = browser.$('dialog[open][aria-labelledby]');
      const error = review.$('[role="alert"]');
      const parameter = review.$('select option[value="ignored"]');
      await browser.waitUntil(async () => {
        if (await error.isDisplayed()) throw new Error(`${file}: ${await error.getText()}`);
        return await parameter.isExisting();
      }, { timeout: 95_000, timeoutMsg: `${file}: the sole parameter was not displayed` });
      assert.equal(await parameter.getText(), "ignored: Int = 7");
      await review.$("select").selectByAttribute("value", "ignored");
      await review.$("button=Preview").click();
      const diff = review.$('section[aria-label="Kotlin edit preview"] pre');
      await browser.waitUntil(async () => {
        if (await error.isDisplayed()) throw new Error(`${file}: ${await error.getText()}`);
        return await diff.isDisplayed();
      }, { timeout: 95_000, timeoutMsg: `${file}: remove-parameter preview was not displayed` });
      const preview = await diff.getText();
      assert.ok(preview.includes(`${name}(); ${name}( /* keep comment */); ${name}(/* omitted */)`));
      assert.equal(await readFile(onDisk, "utf8"), saved);
      await review.$("button=Apply").click();
      await browser.waitUntil(async () => await readFile(onDisk, "utf8") === expected,
        { timeout: 95_000, timeoutMsg: `${file}: applied signature did not reach disk` });
      await review.waitForExist({ reverse: true, timeout: 95_000 });
      await editor.assertBuffer(file, expected);
      const undo = browser.$("button=Undo Kotlin Remove Parameter");
      await undo.waitForEnabled();
      await undo.click();
      await undo.waitForExist({ reverse: true, timeout: 95_000 });
      await browser.waitUntil(async () => await readFile(onDisk, "utf8") === saved,
        { timeout: 95_000, timeoutMsg: `${file}: Undo did not restore the signature` });
      await editor.assertBuffer(file, saved);
    }
    assert.equal(await readFile(path.join(lease.paths.workspace, testKotlinFile), "utf8"),
      mavenTestSources[testKotlinFile]);
    await app.closeNativeWindow();
    await app.assertExited();
  });

async function assertExactKotlinImportBuffer(app: NativeDesktopApplication, editor: NativeEditorSurface,
  file: string, text: string) {
  const browser = app.browser();
  assert.equal(await editor.tab(file).getAttribute("aria-selected"), "true");
  await browser.waitUntil(async () => await editor.renderedText() === text.replaceAll("\r\n", "\n"), {
    timeout: 15_000, timeoutMsg: `${file}: the rendered Kotlin import edit did not match.`,
  });
  await editor.assertDirty(file, true);
  await browser.$("button=Compare with disk").click();
  const comparison = browser.$('[role="dialog"][aria-modal="true"]');
  await comparison.waitForDisplayed();
  assert.equal(await comparison.getComputedLabel(), "Compare with disk");
  assert.equal(await browser.execute(() => document.querySelector(
    '[role="dialog"] [aria-label="Current editor buffer"] pre',
  )?.textContent), text);
  await comparison.$("button=Keep editor buffer").click();
  await comparison.waitForExist({ reverse: true });
}

async function undoKotlinImport(app: NativeDesktopApplication, editor: NativeEditorSurface, file: string) {
  const browser = app.browser();
  assert.equal(await editor.tab(file).getAttribute("aria-selected"), "true");
  // Closing Compare with disk returns focus to the tab. The selected tab identifies
  // the single visible editor even while Monaco supplies a different textbox label.
  await browser.waitUntil(async () => {
    const point = await browser.execute(() => {
      const editors = [...document.querySelectorAll<HTMLElement>(".monaco-code-editor-host .view-lines")]
        .filter(lines => lines.getClientRects().length > 0);
      if (editors.length !== 1) return null;
      const bounds = editors[0].getBoundingClientRect();
      const x = Math.round(bounds.left + bounds.width / 2);
      const y = Math.round(bounds.top + bounds.height / 2);
      const hit = document.elementFromPoint(x, y);
      return editors[0].contains(hit) ? { x, y } : null;
    });
    if (!point) return false;
    await browser.action("pointer").move({ ...point, origin: "viewport" }).down({ button: 0 }).up({ button: 0 }).perform();
    return browser.execute(() => document.activeElement?.matches(".monaco-code-editor-host [role=textbox]") === true);
  }, { timeout: 10_000, timeoutMsg: `${file}: the editor did not regain keyboard focus after comparison.` });
  await browser.keys(["Control", "z"]);
  await browser.keys(["Control", "Home"]);
}

Then<StoryWorld>("Kotlin Quick Fix preserves source headers and editor Undo", { timeout: 160_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const closePanel = browser.$('button[aria-label="Collapse bottom panel"]');
  if (await closePanel.isDisplayed()) await closePanel.click();
  for (const { path: file, eol, header, body, insertLine } of importPreambles) {
    const onDisk = path.join(lease.paths.workspace, file);
    const saved = [...header, "", body, ""].join(eol);
    const draftBody = body.replace("java.time.LocalDate", "LocalDate");
    const draft = [...header, "", draftBody, ""].join(eol);
    const visibleDraft = draft.replaceAll("\r\n", "\n");
    await openSavedKotlinFixture(editor, file, saved);
    await editor.replace(file, visibleDraft, true, { revealStart: true });
    await editor.selectText(file, "LocalDate.EPOCH");
    await browser.keys("ArrowLeft");
    const offset = (await readKotlinProjectTrace(lease)).length;
    await runKotlinEditorCommand(app, file, "Kotlin Quick Fix");
    const action = ".action-widget .monaco-list-row.action";
    await browser.waitUntil(async () => {
      const actions = (await editor.visibleWidgetText(action)).trim();
      const notice = await editor.visibleWidgetText('.monaco-editor-overlaymessage, [role="alert"]');
      if (notice.includes("No code actions available") || notice.includes("The saved Kotlin source changed")) {
        throw new Error(`${file}: ${notice.trim()}`);
      }
      return actions === "Import java.time.LocalDate";
    }, { timeout: 60_000, timeoutMsg: `${file}: Kotlin Quick Fix did not offer java.time.LocalDate.` });
    const digest = createHash("sha256").update(draft).digest("hex");
    assert((await readKotlinProjectTrace(lease)).slice(offset).some(({ event, details }) =>
      event === "refactorkit.daemon.rpc.request" && details.method === "intelligence.query" &&
      details.params?.kind === "quickFix" && details.params.expectedDocumentSha256 === digest &&
      details.params.sourceAuthority?.kind === "immutable-editor-overlay"));
    await browser.keys("Enter");
    const importedLines = draft.split(eol);
    importedLines.splice(insertLine, 0, "", "import java.time.LocalDate");
    const imported = importedLines.join(eol);
    await assertExactKotlinImportBuffer(app, editor, file, imported);
    assert.equal(await readFile(onDisk, "utf8"), saved);
    await undoKotlinImport(app, editor, file);
    await assertExactKotlinImportBuffer(app, editor, file, draft);
    assert.equal(await readFile(onDisk, "utf8"), saved);
    await editor.discardUsingDisk(file, saved, { expectedBuffer: visibleDraft, verifyRenderedBuffer: false });
    await editor.assertBuffer(file, saved.replaceAll("\r\n", "\n"));
  }
});

Then<StoryWorld>("Organize Kotlin Imports preserves source headers and editor Undo", { timeout: 300_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  for (const { path: file, saved, draft, expected } of organizePreambles) {
    const onDisk = path.join(lease.paths.workspace, file);
    const visibleDraft = draft.replaceAll("\r\n", "\n");
    await openSavedKotlinFixture(editor, file, saved);
    await editor.replace(file, visibleDraft, true, { revealStart: true });
    const offset = (await readKotlinProjectTrace(lease)).length;
    await runKotlinEditorCommand(app, file, "Organize Kotlin Imports");
    const progress = browser.$('//span[@role="status" and text()="Organizing Kotlin imports…"]');
    await progress.waitForDisplayed();
    const digest = createHash("sha256").update(draft).digest("hex");
    await browser.waitUntil(async () => {
      const updates = (await readKotlinProjectTrace(lease)).slice(offset);
      const requestIndex = updates.findIndex(({ event, details }) =>
        event === "refactorkit.daemon.rpc.request" && details.method === "intelligence.query" &&
        details.params?.kind === "organizeImports" && details.params.expectedDocumentSha256 === digest &&
        details.params.sourceAuthority?.kind === "immutable-editor-overlay");
      if (requestIndex < 0) return false;
      const request = updates[requestIndex].details;
      const reply = updates.slice(requestIndex + 1).find(({ event, details }) =>
        event === "refactorkit.daemon.rpc.response" && details.method === "intelligence.query" &&
        details.requestId === request.requestId &&
        (details.response?.error || details.response?.result?.requestId === request.params?.requestId));
      if (!reply) return false;
      assert.equal(reply.details.response?.result?.status, "ready",
        `${file}: ${JSON.stringify(reply.details.response).slice(0, 500)}`);
      return true;
    }, { timeout: 125_000, interval: 250, timeoutMsg: `${file}: Organize Kotlin Imports did not return.` });
    await progress.waitForDisplayed({ reverse: true });
    await assertExactKotlinImportBuffer(app, editor, file, expected);
    assert.equal(await readFile(onDisk, "utf8"), saved);
    await undoKotlinImport(app, editor, file);
    await assertExactKotlinImportBuffer(app, editor, file, draft);
    await editor.discardUsingDisk(file, saved, { expectedBuffer: visibleDraft, verifyRenderedBuffer: false });
    await editor.assertBuffer(file, saved.replaceAll("\r\n", "\n"));
    assert.equal(await readFile(onDisk, "utf8"), saved);
  }
  const files = await readdir(lease.paths.workspace, { recursive: true });
  assert.deepEqual(files.filter(file => /\.(?:class|kotlin_module)$/u.test(file)), []);
  await app.closeNativeWindow();
  await app.assertExited();
});

Given<StoryWorld>("the packaged Kotlin editor has a {word} project with two overloads in a second file", { timeout: 60_000 },
  async function (buildTool: string) {
    assert(buildTool === "Maven" || buildTool === "Gradle");
    await prepare(this, { reciprocal: true, remoteText: pointerDeclarations, kotlinSuffix: "\n" + pointerCaller + "\n",
      gradleRepository: buildTool === "Gradle" ? gradleInputs().repository : undefined });
  });

When<StoryWorld>("the person loads the evaluated classpath for Kotlin navigation", { timeout: 155_000 }, async function () {
  const { app, buildTool } = session(this);
  await loadKotlinClasspath(app, buildTool, file);
});

async function kotlinModifiedClick(app: NativeDesktopApplication, drag = false) {
  const browser = app.browser();
  const point = await browser.waitUntil(async () => await browser.execute((expectedLine) => {
    const row = Array.from(document.querySelectorAll(".monaco-editor .view-line"))
      .find(line => line.textContent?.replaceAll("\u00a0", " ").includes(expectedLine));
    if (!row) return null;
    const token = "pointerTarget";
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.textContent?.indexOf(token) ?? -1;
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + token.length);
      const bounds = range.getBoundingClientRect();
      const x = Math.round(bounds.left + bounds.width / 2);
      const y = Math.round(bounds.top + bounds.height / 2);
      if (bounds.width && bounds.height && row.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;
  }, "fun pointerProbe") || false, { timeout: 10_000, timeoutMsg: "The Kotlin call token is not visible" });

  await browser.execute(() => {
    const root = document.documentElement;
    const attribute = "data-native-kotlin-click";
    root.removeAttribute(attribute);
    document.addEventListener("mousedown", event => {
      const target = event.target instanceof Element ? event.target.closest(".view-line") : null;
      root.setAttribute(attribute, JSON.stringify({
        ctrl: event.ctrlKey, button: event.button, text: target?.textContent?.trim() ?? "",
      }));
    }, { capture: true, once: true });
  });
  try {
    await browser.performActions([{ type: "key", id: "kotlin-definition-modifier", actions: [{ type: "keyDown", value: "\uE009" }] }]);
    await browser.performActions([{
      type: "pointer", id: "kotlin-definition-pointer", parameters: { pointerType: "mouse" },
      actions: [
        { type: "pointerMove", ...point, origin: "viewport" },
        { type: "pointerDown", button: 0 },
        ...(drag ? [
          { type: "pointerMove" as const, x: point.x + 30, y: point.y, origin: "viewport" as const, duration: 80 },
          { type: "pointerMove" as const, ...point, origin: "viewport" as const, duration: 80 },
        ] : []),
        { type: "pointerUp", button: 0 },
      ],
    }]);
  } finally {
    await browser.releaseActions();
  }
  const observed = await browser.execute(() => document.documentElement.getAttribute("data-native-kotlin-click"));
  assert(observed, "WebKit did not receive the Kotlin pointer gesture");
  const input = JSON.parse(observed) as { ctrl: boolean; button: number; text: string };
  assert(input.ctrl && input.button === 0 && input.text.includes("pointerTarget"), observed);
}

async function assertPointerDeclaration(app: NativeDesktopApplication, content: string) {
  const line = content.split("\n").indexOf(pointerTarget) + 1;
  const column = pointerTarget.indexOf("pointerTarget") + 1;
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  try {
    await browser.waitUntil(async () => {
      const tab = editor.tab(remote);
      return await tab.isExisting() && await tab.getAttribute("aria-selected") === "true" &&
        await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === `Line ${line}, column ${column}`;
    }, { timeout: 40_000, timeoutMsg: "Modified click did not open the String overload" });
  } catch (error) {
    const observed = await browser.execute(() => ({
      tab: document.querySelector('[role="tab"][data-path][aria-selected="true"]')?.getAttribute("data-path"),
      cursor: document.querySelector('[data-testid="editor-cursor-position"]')?.getAttribute("aria-label"),
      notice: document.querySelector('[role="status"][aria-label="Kotlin Go to Definition"]')?.textContent,
    }));
    throw new Error(`Modified click expected ${remote} at line ${line}, column ${column}. Observed ${JSON.stringify(observed)}`, { cause: error });
  }
  await editor.assertBuffer(remote, content);
}

Then<StoryWorld>("Ctrl-drag stays in the caller and Ctrl-click opens the exact saved overload", { timeout: 70_000 }, async function () {
  const { app, lease, kotlin } = session(this);
  const editor = new NativeEditorSurface(app);
  await editor.open(file, kotlin);
  assert.equal(await editor.tab(remote).isExisting(), false);
  const definitionRequests = async () => (await readKotlinProjectTrace(lease)).filter(({ event, details }) =>
    event === "refactorkit.daemon.rpc.request" && /^kotlin-definition-\d+$/u.test(details.params?.requestId ?? "") &&
      (details.method === "kotlin.definition" ||
      details.method === "intelligence.query" && details.params?.kind === "definition")).length;
  const before = await definitionRequests();
  await kotlinModifiedClick(app, true);
  assert.equal(await editor.tab(file).getAttribute("aria-selected"), "true");
  await editor.assertBuffer(file, kotlin);
  await editor.assertDirty(file, false);
  await kotlinModifiedClick(app);
  await assertPointerDeclaration(app, pointerDeclarations);
  assert.equal(await definitionRequests(), before + 1, "Only the completed click may request a definition");
});

Then<StoryWorld>("Ctrl-click follows the moved declaration in the destination draft without saving", { timeout: 80_000 }, async function () {
  const { app, lease, kotlin, buildTool } = session(this);
  const editor = new NativeEditorSurface(app);
  const moved = pointerDeclarations.replace(pointerTarget, "\n\n" + pointerTarget);
  await editor.replace(remote, moved);
  await editor.open(file, kotlin);
  await kotlinModifiedClick(app);
  await assertPointerDeclaration(app, moved);
  await editor.assertDirty(remote, true);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
  assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), pointerDeclarations);
  await editor.discardUsingDisk(remote, pointerDeclarations, { expectedBuffer: moved });
  await assert.rejects(access(path.join(lease.paths.workspace, buildTool === "gradle" ? "build/classes" : "target/classes")), { code: "ENOENT" });
  await app.closeNativeWindow();
  await app.assertExited();
});

async function findPointerUsages(app: NativeDesktopApplication) {
  const editor = new NativeEditorSurface(app);
  const browser = app.browser();
  await editor.selectText(file, "pointerTarget");
  await browser.keys(["ArrowLeft"]);
  await browser.keys(["ArrowRight"]);
  await browser.keys(["Shift", "F12"]);
  return browser.$('section[aria-label="Kotlin Usages"]');
}

async function openPointerUsage(app: NativeDesktopApplication, content: string, call: string) {
  const line = content.split("\n").indexOf(call) + 1;
  const column = call.indexOf("pointerTarget") + 1;
  assert(line > 0 && column > 0);
  const browser = app.browser();
  const result = browser.$('section[aria-label="Kotlin Usages"]').$(`button=${file}:${line}:${column}`);
  await result.waitForDisplayed({ timeout: 80_000 });
  await result.click();
  await browser.waitUntil(async () =>
    await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === `Line ${line}, column ${column}`,
  { timeout: 10_000, timeoutMsg: "Find Usages did not open the exact overload call" });
}

Then<StoryWorld>("Shift+F12 finds the saved call to the String overload", { timeout: 105_000 }, async function () {
  const { app, kotlin } = session(this);
  const panel = await findPointerUsages(app);
  await openPointerUsage(app, kotlin, pointerCaller);
  assert.match(await panel.$('[role="status"]').getText(), /1 verified usage\. Results are partial\./u);
});

Then<StoryWorld>("Shift+F12 finds an added String call without saving the draft or including the Int overload", { timeout: 125_000 },
  async function () {
    const { app, lease, kotlin, buildTool } = session(this);
    const editor = new NativeEditorSurface(app);
    const added = 'fun secondPointer(): String = /* 😀 */ pointerTarget("other")';
    const decoy = "fun decoyPointer(): Int = pointerTarget(7)";
    const draft = kotlin + added + "\n" + decoy + "\n";
    await editor.replace(file, draft);
    const panel = await findPointerUsages(app);
    await openPointerUsage(app, draft, added);
    assert.match(await panel.$('[role="status"]').getText(), /2 verified usages\. Results are partial\./u);
    assert.equal(await panel.$(`button=${file}:${draft.split("\n").indexOf(decoy) + 1}:${decoy.indexOf("pointerTarget") + 1}`).isExisting(), false);
    await editor.assertDirty(file, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
    await editor.discardUsingDisk(file, kotlin, { expectedBuffer: draft });
    await assert.rejects(access(path.join(lease.paths.workspace, buildTool === "gradle" ? "build/classes" : "target/classes")), { code: "ENOENT" });
    await app.closeNativeWindow();
    await app.assertExited();
  });

async function selectKotlinNavigationName(app: NativeDesktopApplication, name: string, activePath = file) {
  const browser = app.browser();
  await new NativeEditorSurface(app).selectText(activePath, name);
  await browser.keys(["ArrowRight"]);
  await browser.keys(["ArrowLeft"]);
}

async function assertKotlinNavigationCursor(app: NativeDesktopApplication, content: string, declaration: string, name: string) {
  const line = content.split("\n").indexOf(declaration) + 1;
  const column = declaration.indexOf(name) + 1;
  assert(line > 0 && column > 0);
  const cursor = app.browser().$('[data-testid="editor-cursor-position"]');
  await app.browser().waitUntil(async () => await cursor.getAttribute("aria-label") === `Line ${line}, column ${column}`,
    { timeout: 15_000, timeoutMsg: `Kotlin navigation did not reveal ${name}` });
}

Then<StoryWorld>("Find Implementations and Show Type Hierarchy open the exact implementation", { timeout: 130_000 },
  async function () {
    const { app, kotlin } = session(this);
    const browser = app.browser();
    const implementation = "class OldImplementation : OldContract";
    const line = kotlin.split("\n").indexOf(implementation) + 1;
    const label = `OldImplementation · ${file}:${line}:7`;
    for (const [panelName, shortcut] of [
      ["Kotlin Implementations", ["Control", "F12"]],
      ["Kotlin Type Hierarchy", ["Control", "Shift", "F12"]],
    ] as const) {
      await selectKotlinNavigationName(app, "OldContract");
      await browser.keys([...shortcut]);
      const panel = browser.$(`section[aria-label="${panelName}"]`);
      const result = panel.$(`button=${label}`);
      await result.waitForDisplayed({ timeout: 50_000 });
      await result.click();
      await assertKotlinNavigationCursor(app, kotlin, implementation, "OldImplementation");
    }
  });

Then<StoryWorld>("Show Call Hierarchy opens the exact callee", { timeout: 85_000 }, async function () {
  const { app, kotlin } = session(this);
  const browser = app.browser();
  await selectKotlinNavigationName(app, "oldRoot");
  await browser.keys(["Control", "Shift", "F11"]);
  const panel = browser.$('section[aria-label="Kotlin Call Hierarchy"]');
  const line = kotlin.split("\n").indexOf(oldCallee) + 1;
  const result = panel.$(`button=oldLeaf · ${file}:${line}:5`);
  await result.waitForDisplayed({ timeout: 60_000 });
  await result.click();
  await assertKotlinNavigationCursor(app, kotlin, oldCallee, "oldLeaf");
});

Then<StoryWorld>("Go to Type Definition opens the declaration moved in the draft", { timeout: 90_000 }, async function () {
  const { app, kotlin, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const declaration = "class OldImplementation : OldContract";
  const draft = kotlin.replace(declaration, "\n\n" + declaration);
  await editor.selectText(file, declaration);
  await browser.keys(["ArrowLeft"]);
  await browser.keys(["Enter"]);
  await browser.keys(["Enter"]);
  await browser.keys(["Control", "Home"]);
  await editor.assertBuffer(file, draft);
  await selectKotlinNavigationName(app, "/* 😀 */ definitionProbe");
  await browser.$("button=Commands").click();
  const palette = browser.$('[role="dialog"][aria-label="Command palette"]');
  await palette.waitForDisplayed();
  await palette.$('input[aria-label="Search commands"]').setValue("Go to Type Definition");
  await palette.$('[role="option"][aria-label^="Go to Type Definition"]').click();
  await assertKotlinNavigationCursor(app, draft, declaration, "OldImplementation");
  await editor.assertDirty(file, true);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
  await editor.focus(file);
  await browser.keys(["Control", "z"]);
  const oneLineMoved = kotlin.replace(declaration, "\n" + declaration);
  const afterUndo = await browser.waitUntil(async () => {
    const text = await editor.renderedText({ file });
    return text === kotlin || text === oneLineMoved ? text : false;
  }, { timeout: 10_000, timeoutMsg: "Undo did not remove the inserted lines" });
  if (afterUndo === oneLineMoved) await browser.keys(["Control", "z"]);
  await editor.assertBuffer(file, kotlin);
  await editor.assertDirty(file, false);
});

Then<StoryWorld>("Kotlin completion expands that framework's test class only in the owning test sources", { timeout: 75_000 },
  async function () {
    const { app, lease, buildTool } = session(this);
    const browser = app.browser();
    const editor = new NativeEditorSurface(app);
    const template = (label: string) => browser.$(`.suggest-widget.visible .monaco-list-row[aria-label^="${label}"]`);
    const expected = buildTool === "gradle" ? { label: "test4", annotation: "org.junit.Test" }
      : { label: "test5", annotation: "org.junit.jupiter.api.Test" };
    for (const directory of ["app/src/main", "app/src/main/kotlin", "app/src/main/kotlin/fixture"])
      await editor.activateTreeItem(directory, "aria-expanded");
    await editor.open(productionKotlinFile, mavenTestSources[productionKotlinFile]);
    await editor.focus(productionKotlinFile);
    await browser.keys(["Control", "End"]);
    await browser.keys(["Control", "Space"]);
    await template("forin").waitForDisplayed({ timeout: 15_000 });
    for (const label of ["test4", "test5", "testng"]) assert.equal(await template(label).isExisting(), false);
    await browser.keys("Escape");

    await editor.open(testKotlinFile, testTemplateSource);
    await editor.focus(testKotlinFile);
    await browser.keys(["Control", "End"]);
    await browser.keys("ArrowUp");
    await browser.keys("End");
    const cursor = browser.$('[data-testid="editor-cursor-position"]');
    await browser.waitUntil(async () => await cursor.getAttribute("aria-label") === "Line 3, column 5",
      { timeout: 5_000, timeoutMsg: "The caret did not reach the test template prefix" });
    await browser.keys(["Control", "Space"]);
    await template(expected.label).waitForClickable({ timeout: 15_000 });
    for (const label of ["test4", "test5", "testng"])
      if (label !== expected.label) assert.equal(await template(label).isExisting(), false);
    await template(expected.label).click();
    await browser.keys("Tab");
    await browser.keys("Tab");
    await browser.keys("check(true)");
    const draft = `package fixture\n\nclass ExampleTest {\n  @${expected.annotation}\n  fun works() {\n    check(true)\n  }\n}\n`;
    await editor.assertBuffer(testKotlinFile, draft);
    await editor.assertDirty(testKotlinFile, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, testKotlinFile), "utf8"), testTemplateSource);
    await editor.discardUsingDisk(testKotlinFile, testTemplateSource, { expectedBuffer: draft });
  });

Then<StoryWorld>("the test template leaves the saved project sources and outputs intact", { timeout: 30_000 }, async function () {
  const { app, lease, buildTool } = session(this);
  assert.equal(await readFile(path.join(lease.paths.workspace, testKotlinFile), "utf8"), testTemplateSource);
  assert.equal(await readFile(path.join(lease.paths.workspace, productionKotlinFile), "utf8"), mavenTestSources[productionKotlinFile]);
  for (const output of buildTool === "gradle" ? ["build/classes"] : ["target/classes", "target/test-classes"])
    await assert.rejects(access(path.join(lease.paths.workspace, "app", output)), { code: "ENOENT" });
  await app.closeNativeWindow();
  await app.assertExited();
});

When<StoryWorld>("the person evaluates Gradle with a different project JDK", async function () {
  const { app } = session(this);
  const runtime = process.env.IDE_KOTLIN_STRUCTURE_TEST_JDK;
  assert(runtime);
  const incompatibleJdk = await incompatibleKotlinJdk();
  const panel = await openKotlinGradleSettings(app);
  await kotlinProjectJdkField(app).setValue(incompatibleJdk);
  await panel.$("#java-gradle-runtime-home").setValue(runtime);
  await panel.$("button=Evaluate Gradle project").click();
});

Then<StoryWorld>("Java Project offers to edit the mismatched project JDK", { timeout: 155_000 }, async function () {
  const { app } = session(this);
  const panel = app.browser().$('section[aria-label="Java project context"]');
  await panel.$("button=Edit project JDK").waitForClickable({ timeout: 135_000 });
  assert.match(await panel.getText(), /A Gradle source set selects a different compiler SDK/u);
  assert.match(await panel.getText(), /The Gradle runtime JDK only controls the Gradle process/u);
  assert.equal((await panel.getText()).includes("gradle-effective-v1 · available"), false);
});

When<StoryWorld>("the person selects the matching project JDK and evaluates Gradle again", { timeout: 155_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const runtime = process.env.IDE_KOTLIN_STRUCTURE_TEST_JDK;
  assert(runtime);
  const panel = browser.$('section[aria-label="Java project context"]');
  const runtimeField = panel.$("#java-gradle-runtime-home");
  await panel.$("button=Edit project JDK").click();
  await panel.$("#java-project-sdk-home:focus").waitForExist({ timeout: 5_000 });
  assert.equal(await kotlinProjectJdkField(app).getValue(), process.env.IDE_KOTLIN_UNSUPPORTED_JDK);
  assert.equal(await runtimeField.getValue(), runtime);
  await kotlinProjectJdkField(app).setValue(runtime);
  assert.equal(await runtimeField.getValue(), runtime);
  await evaluateKotlinGradleProject(app);
});

When<StoryWorld>("the person changes the Gradle build script without saving", async function () {
  const { app } = session(this);
  const surface = new NativeEditorSurface(app);
  const { build } = gradleInputs();
  await app.browser().$('[role="tab"][aria-label="Files"]').click();
  await surface.open(gradleBuildPath, build);
  await surface.replace(gradleBuildPath, build + gradleBuildDraft);
  await surface.tab(file).click();
});

async function assertBlockedGradleOutline(app: NativeDesktopApplication, notice: RegExp) {
  const browser = app.browser();
  await browser.$('[role="tab"][aria-label="Structure"]').click();
  const panel = browser.$('section[aria-label="Kotlin Structure"]');
  await browser.waitUntil(async () => notice.test(await panel.getText()),
    { timeout: 10_000, timeoutMsg: "Kotlin Structure did not explain the build restriction" });
  assert.equal(await panel.$("button=Read Kotlin declarations").isEnabled(), false);
  assert.equal(await panel.$('button[aria-label="Open function suffix"]').isExisting(), false);
}

Then<StoryWorld>("Kotlin Structure withdraws the result and blocks a new read", async function () {
  const { app, lease } = session(this);
  await assertBlockedGradleOutline(app, /Save or discard the modified Maven or Gradle build files/u);
  assert.equal(await readFile(path.join(lease.paths.workspace, gradleBuildPath), "utf8"), gradleInputs().build);
});

When<StoryWorld>("the person discards the Gradle build draft", async function () {
  const { app } = session(this);
  const surface = new NativeEditorSurface(app);
  const { build } = gradleInputs();
  await surface.tab(gradleBuildPath).click();
  await surface.discardUsingDisk(gradleBuildPath, build, { expectedBuffer: build + gradleBuildDraft });
  await surface.tab(file).click();
});

When<StoryWorld>("the person saves a change to the Gradle build script", async function () {
  const { app } = session(this);
  const surface = new NativeEditorSurface(app);
  await surface.tab(gradleBuildPath).click();
  await surface.replace(gradleBuildPath, gradleInputs().build + gradleBuildDraft);
  await surface.save(gradleBuildPath);
  await surface.assertDirty(gradleBuildPath, false);
  await surface.tab(file).click();
});

Then<StoryWorld>("Kotlin Structure waits for a new project evaluation", async function () {
  const { app, lease } = session(this);
  await assertBlockedGradleOutline(app, /Synchronize the project in Java Project before using Kotlin project analysis/u);
  assert.equal(await readFile(path.join(lease.paths.workspace, gradleBuildPath), "utf8"), gradleInputs().build + gradleBuildDraft);
});

Then<StoryWorld>("the IDE restores the build script and closes without compiling the Gradle project", async function () {
  const { app, lease } = session(this);
  const surface = new NativeEditorSurface(app);
  const { build } = gradleInputs();
  await surface.tab(gradleBuildPath).click();
  await surface.replace(gradleBuildPath, build);
  await surface.save(gradleBuildPath);
  await surface.assertDirty(gradleBuildPath, false);
  assert.equal(await readFile(path.join(lease.paths.workspace, gradleBuildPath), "utf8"), build);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source);
  assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), remoteSource);
  assert.equal(await readFile(path.join(lease.paths.workspace, javaCaller), "utf8"), javaCallerSource);
  await assert.rejects(access(path.join(lease.paths.workspace, "build/classes")), { code: "ENOENT" });
  await app.closeNativeWindow();
  await app.assertExited();
});

When<StoryWorld>("the person loads the Kotlin compiler from a {word} repository and saves it in Languages settings", { timeout: 120_000 }, async function (repositoryKind: string) {
  assert(repositoryKind === "local" || repositoryKind === "shared");
  const { app, lease } = session(this);
  const compiler = process.env[compilerVariable];
  const classpath = process.env[classpathVariable]?.split(path.delimiter);
  assert(compiler && classpath);
  const browser = app.browser();
  const openCompilerRecovery = async (reason: RegExp) => {
    await placeOnCall(app);
    await browser.keys(["F12"]);
    const refusal = browser.$('[role="status"][aria-label="Kotlin Go to Definition"]');
    let message = "";
    await browser.waitUntil(async () => {
      if (await refusal.isDisplayed()) message = await refusal.getText();
      return reason.test(message);
    }, { timeout: 20_000 }).catch(() => {
      assert.fail(`F12 compiler recovery expected ${reason}, received ${JSON.stringify(message)}`);
    });
    const recovery = refusal.$("button=Open Kotlin compiler settings");
    await recovery.waitForClickable();
    await recovery.click();
    const form = browser.$('form[aria-label="Kotlin compiler"]');
    await form.$("input").waitForEnabled();
    await form.$("input:focus").waitForExist({ timeout: 5_000 });
    return form;
  };
  const closeSettings = () => browser.$('button[aria-label="Close settings"]').click();
  const openSettings = async () => {
    await browser.$("button=Settings").click();
    await browser.$('nav[aria-label="Settings sections"]').$("button*=Languages").click();
    const settingsForm = browser.$('form[aria-label="Kotlin compiler"]');
    await settingsForm.$("input").waitForEnabled();
    return settingsForm;
  };
  let form = repositoryKind === "shared" ? await openSettings()
    : await openCompilerRecovery(/Configure the Kotlin compiler JAR and its dependencies/u);
  const maven = path.join(lease.paths.home, ".m2", "repository");
  const gradle = path.join(lease.paths.root, localCompilerGradleHome);
  const sharedCache = path.join(lease.paths.root, sharedCompilerGradleCache);
  const findLocal = () => form.$("button=Find Kotlin 2.0.21 in local caches").click();
  await findLocal();
  const missing = form.$('[role="alert"]');
  await missing.waitForDisplayed();
  assert.match(await missing.getText(), /No verified Kotlin 2\.0\.21 compiler was found/u);
  assert.equal(await form.$("button=Save Kotlin compiler").isEnabled(), false);
  const coordinates = [
    ["org.jetbrains.kotlin", "kotlin-compiler-embeddable", "2.0.21"],
    ["org.jetbrains.kotlin", "kotlin-stdlib", "2.0.21"],
    ["org.jetbrains.kotlin", "kotlin-script-runtime", "2.0.21"],
    ["org.jetbrains.kotlin", "kotlin-reflect", "1.6.10"],
    ["org.jetbrains.kotlin", "kotlin-daemon-embeddable", "2.0.21"],
    ["org.jetbrains.intellij.deps", "trove4j", "1.0.20200330"],
    ["org.jetbrains.kotlinx", "kotlinx-coroutines-core-jvm", "1.6.4"],
    ["org.jetbrains", "annotations", "13.0"],
  ];
  const pathsFor = await Promise.all(coordinates.map(async ([group, artifact, version]) => {
    const basename = `${artifact}-${version}.jar`;
    const original = [compiler, ...classpath].find(item => path.basename(item) === basename);
    assert.ok(original, `Missing Kotlin acceptance artifact ${basename}`);
    const gradleHash = createHash("sha1").update(await readFile(original)).digest("hex");
    const mavenJar = path.join(maven, ...group.split("."), artifact, version, basename);
    const gradleJar = path.join(gradle, "caches", "modules-2", "files-2.1", group, artifact, version, gradleHash, basename);
    for (const jar of [mavenJar, gradleJar]) {
      await mkdir(path.dirname(jar), { recursive: true });
      await copyFile(original, jar);
    }
    return { mavenJar, gradleJar, original };
  }));
  const compilerInput = () => form.$("input");
  const dependencyPaths = () => form.$("textarea");
  const formStatus = () => form.$('[role="status"]');
  const formError = () => form.$('[role="alert"]');
  const load = async (repository: string) => {
    await form.$('input[name="compilerRepository"]').setValue(repository);
    await form.$("button=Load Kotlin 2.0.21").click();
  };
  const verifyLoaded = async (paths: string[]) => {
    const [selectedCompiler, ...dependencies] = paths;
    await formStatus().waitForDisplayed();
    assert.match(await formStatus().getText(), /Review the paths and save/u);
    assert.equal(await compilerInput().getValue(), selectedCompiler);
    assert.equal(await dependencyPaths().getValue(), dependencies.join("\n"));
  };
  await load(gradle);
  await verifyLoaded(pathsFor.map(item => item.gradleJar));
  await assert.rejects(readFile(path.join(lease.paths.ideHome, "kotlin-compiler.json")), { code: "ENOENT" });

  const annotations = pathsFor.at(-1)!;
  await writeFile(annotations.mavenJar, "changed artifact");
  await findLocal();
  await verifyLoaded(pathsFor.map(item => item.gradleJar));
  await load(maven);
  await formError().waitForDisplayed();
  assert.match(await formError().getText(), /annotations-13\.0\.jar does not match/u);
  assert.equal(await compilerInput().getValue(), pathsFor[0].gradleJar);
  if (repositoryKind === "shared") {
    const sharedPaths = pathsFor.map(({ gradleJar }) =>
      path.join(sharedCache, path.relative(path.join(gradle, "caches"), gradleJar)));
    await mkdir(sharedCache);
    await rename(path.join(gradle, "caches", "modules-2"), path.join(sharedCache, "modules-2"));
    await findLocal();
    await verifyLoaded(sharedPaths);
    await load(sharedCache);
    await verifyLoaded(sharedPaths);
    const [sharedCompiler, ...sharedClasspath] = sharedPaths;
    const sharedRepository = await realpath(sharedCache);
    const settingsFile = path.join(lease.paths.ideHome, "kotlin-compiler.json");
    const sharedAnnotations = sharedPaths.at(-1)!;
    await writeFile(sharedAnnotations, "changed after loading the shared cache");
    await form.$("button=Save Kotlin compiler").click();
    await formError().waitForDisplayed();
    assert.match(await formError().getText(), /annotations-13\.0\.jar does not match/u);
    await assert.rejects(readFile(settingsFile, "utf8"), { code: "ENOENT" });
    await copyFile(annotations.original, sharedAnnotations);
    await form.$("button=Save Kotlin compiler").click();
    await browser.waitUntil(async () => {
      if (await formError().isDisplayed()) throw new Error(await formError().getText());
      return await formStatus().isDisplayed() && (await formStatus().getText()) === "Kotlin compiler saved.";
    }, { timeout: 10_000, timeoutMsg: "The shared Gradle compiler configuration was not saved" });
    assert.deepEqual(JSON.parse(await readFile(settingsFile, "utf8")), {
      compilerJar: sharedCompiler, compilerClasspath: sharedClasspath, verifiedRepository: sharedRepository,
    });
    await closeSettings();
    form = await openSettings();
    assert.equal(await compilerInput().getValue(), sharedCompiler);
    assert.equal(await dependencyPaths().getValue(), sharedClasspath.join("\n"));

    // Keep the compiler in the local cache and its dependencies in the shared cache.
    const localCompiler = pathsFor[0].gradleJar;
    const savedShared = await readFile(settingsFile, "utf8");
    await mkdir(path.dirname(localCompiler), { recursive: true });
    await rename(sharedCompiler, localCompiler);
    await findLocal();
    await verifyLoaded([localCompiler, ...sharedClasspath]);
    await load(gradle);
    await verifyLoaded([localCompiler, ...sharedClasspath]);
    assert.equal(await readFile(settingsFile, "utf8"), savedShared);

    await writeFile(sharedAnnotations, "changed after loading the split Gradle cache");
    await form.$("button=Save Kotlin compiler").click();
    await formError().waitForDisplayed();
    assert.match(await formError().getText(), /annotations-13\.0\.jar does not match/u);
    assert.equal(await readFile(settingsFile, "utf8"), savedShared);
    await copyFile(annotations.original, sharedAnnotations);
    await form.$("button=Save Kotlin compiler").click();
    await browser.waitUntil(async () => {
      if (await formError().isDisplayed()) throw new Error(await formError().getText());
      return await formStatus().isDisplayed() && (await formStatus().getText()) === "Kotlin compiler saved.";
    }, { timeout: 10_000, timeoutMsg: "The split Gradle compiler configuration was not saved" });
    assert.deepEqual(JSON.parse(await readFile(settingsFile, "utf8")), {
      compilerJar: localCompiler,
      compilerClasspath: sharedClasspath,
      verifiedRepository: await realpath(gradle),
      verifiedSharedGradleCache: sharedRepository,
    });
    await closeSettings();
    form = await openSettings();
    assert.equal(await compilerInput().getValue(), localCompiler);
    assert.equal(await dependencyPaths().getValue(), sharedClasspath.join("\n"));
    await form.$(`span=${sharedRepository}`).waitForDisplayed();
    await closeSettings();
    return;
  }
  await copyFile(annotations.original, annotations.mavenJar);
  await findLocal();
  await verifyLoaded(pathsFor.map(item => item.mavenJar));
  const [expectedCompiler, ...expectedClasspath] = pathsFor.map(item => item.mavenJar);
  const expected = { compilerJar: expectedCompiler, compilerClasspath: expectedClasspath, verifiedRepository: await realpath(maven) };
  await writeFile(annotations.mavenJar, "changed after loading");
  await form.$("button=Save Kotlin compiler").click();
  await formError().waitForDisplayed();
  assert.match(await formError().getText(), /annotations-13\.0\.jar does not match/u);
  await assert.rejects(readFile(path.join(lease.paths.ideHome, "kotlin-compiler.json")), { code: "ENOENT" });
  await copyFile(annotations.original, annotations.mavenJar);
  await form.$("button=Save Kotlin compiler").click();
  await browser.waitUntil(async () => {
    const alert = form.$('[role="alert"]');
    if (await alert.isDisplayed()) throw new Error(await alert.getText());
    return form.$('[role="status"]').isDisplayed();
  }, { timeout: 10_000, timeoutMsg: "Kotlin compiler settings did not report a save result" });
  assert.equal(await form.$('[role="status"]').getText(), "Kotlin compiler saved.");
  assert.deepEqual(JSON.parse(await readFile(path.join(lease.paths.ideHome, "kotlin-compiler.json"), "utf8")),
    expected);
  await form.$("input").setValue("relative-compiler.jar");
  await form.$("button=Save Kotlin compiler").click();
  await form.$('[role="alert"]').waitForDisplayed();
  assert.match(await form.$('[role="alert"]').getText(), /existing absolute Kotlin compiler JAR/);
  assert.deepEqual(JSON.parse(await readFile(path.join(lease.paths.ideHome, "kotlin-compiler.json"), "utf8")),
    expected);
  await closeSettings();
  form = await openSettings();
  const wrongCompiler = path.join(lease.paths.root, "not-a-compiler.jar");
  await copyFile(pathsFor[1].original, wrongCompiler);
  await compilerInput().setValue(wrongCompiler);
  assert.equal(await compilerInput().getValue(), wrongCompiler);
  assert.equal(await dependencyPaths().getValue(), expectedClasspath.join("\n"));
  await form.$("button=Save Kotlin compiler").click();
  const settingsFile = path.join(lease.paths.ideHome, "kotlin-compiler.json");
  await browser.waitUntil(async () => {
    if (await formError().isDisplayed()) throw new Error(await formError().getText());
    return await formStatus().isDisplayed() && (await formStatus().getText()) === "Kotlin compiler saved." &&
      JSON.parse(await readFile(settingsFile, "utf8")).compilerJar === wrongCompiler;
  }, { timeout: 10_000, timeoutMsg: "The manual Kotlin configuration was not saved" });
  await closeSettings();

  form = await openCompilerRecovery(/could not verify the compiler JAR/u);
  assert.equal(await compilerInput().getValue(), wrongCompiler);
  await load(maven);
  await verifyLoaded(pathsFor.map(item => item.mavenJar));
  await form.$("button=Save Kotlin compiler").click();
  await browser.waitUntil(async () => {
    if (await formError().isDisplayed()) throw new Error(await formError().getText());
    return await formStatus().isDisplayed() && (await formStatus().getText()) === "Kotlin compiler saved." &&
      JSON.parse(await readFile(settingsFile, "utf8")).verifiedRepository === expected.verifiedRepository;
  }, { timeout: 10_000, timeoutMsg: "The verified Kotlin configuration was not restored" });
  assert.deepEqual(JSON.parse(await readFile(settingsFile, "utf8")), expected);
  await closeSettings();
  form = await openSettings();
  assert.equal(await compilerInput().getValue(), expectedCompiler);
  assert.equal(await dependencyPaths().getValue(), expectedClasspath.join("\n"));
  await closeSettings();
});

Given<StoryWorld>("the packaged Kotlin editor has a Maven JVM project with compiled Java output", { timeout: 60_000 }, async function () {
  await prepare(this, { compiledJava: true });
});

When<StoryWorld>("the person reads Kotlin Structure and opens the suffix declaration", { timeout: 45_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const cursor = browser.$('[data-testid="editor-cursor-position"]');
  const suffixLocation = "Line 4, column 17";
  await cursor.waitForExist();
  // Start away from the destination so the outline click must reveal it.
  if (await cursor.getAttribute("aria-label") === suffixLocation) {
    await new NativeEditorSurface(app).focus(file);
    await browser.keys(["ArrowRight"]);
    await browser.waitUntil(async () => await cursor.getAttribute("aria-label") !== suffixLocation,
      { timeout: 8_000, timeoutMsg: "The Kotlin cursor stayed at the outline destination" });
  }
  await browser.$('[role="tab"][aria-label="Structure"]').click();
  const read = browser.$("button=Read Kotlin declarations");
  await read.waitForEnabled();
  await read.click();
  const symbol = browser.$('button[aria-label="Open function suffix"]');
  await browser.waitUntil(async () => {
    const error = browser.$('section[aria-label="Kotlin Structure"] [role="alert"]');
    if (await error.isExisting()) throw new Error(await error.getText());
    return symbol.isDisplayed();
  }, { timeout: 30_000, timeoutMsg: "The provider did not return the Kotlin suffix declaration" });
  await symbol.click();
});

async function placeOnCall(app: NativeDesktopApplication, line = 3, activePath = file, text = source) {
  const browser = app.browser();
  await new NativeEditorSurface(app).focus(activePath);
  await browser.keys(["Control", "Home"]);
  for (let row = 1; row < line; row++) await browser.keys(["ArrowDown"]);
  for (const key of ["End", "ArrowLeft", "ArrowLeft", "ArrowLeft"])
    await browser.keys([key]);
  const call = text.split("\n")[line - 1]!;
  const position = browser.$('[data-testid="editor-cursor-position"]');
  assert.equal(await position.getAttribute("aria-label"), `Line ${line}, column ${call.length - 2}`);
}

const navigationCancellationCommands = {
  definition: { shortcut: ["F12"], kind: "definition", requestPrefix: "definition", panel: undefined },
  "usage search": { shortcut: ["Control", "Alt", "r"], kind: "references", requestPrefix: "usages", panel: "Kotlin Usages" },
  "implementation search": { shortcut: ["Control", "F12"], kind: "implementations", requestPrefix: "implementations", panel: "Kotlin Implementations" },
  "type hierarchy": { shortcut: ["Control", "Shift", "F12"], kind: "typeHierarchy", requestPrefix: "type-hierarchy", panel: "Kotlin Type Hierarchy" },
  "call hierarchy": { shortcut: ["Control", "Shift", "F11"], kind: "callHierarchy", requestPrefix: "call-hierarchy", panel: "Kotlin Call Hierarchy" },
} as const;

Then<StoryWorld>(/^Kotlin F12 interrupts the (automatic|manual) draft check and the check resumes$/, { timeout: 155_000 },
  async function (check: "automatic" | "manual") {
    const { app, lease, kotlin, buildTool } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    if (buildTool === "maven") {
      await browser.$('[role="tab"][aria-label="Project"]').click();
      const project = browser.$('section[aria-label="Java project context"]');
      await project.$("button=Synchronize project").click();
      await browser.waitUntil(async () => (await project.getText()).includes("maven-effective-v1 · available"),
        { timeout: 30_000, timeoutMsg: "Maven did not synchronize the project for Kotlin analysis" });
    } else {
      await openKotlinGradleSettings(app);
      await evaluateKotlinGradleProject(app);
    }

    const declaration = 'fun /* 😀 */ currentTarget(): String = "current"';
    const call = "fun priorityProbe(): String = /* 😀 */ currentTarget()";
    const draft = `${kotlin}\n${declaration}\n${call}`;
    const digest = createHash("sha256").update(draft).digest("hex");
    let offset = (await readKotlinProjectTrace(lease)).length;
    await surface.replace(file, draft);
    const positionOnCall = async () => {
      await surface.focus(file);
      await browser.keys(["Control", "End"]);
      for (const key of ["ArrowLeft", "ArrowLeft", "ArrowLeft"]) await browser.keys(key);
      assert.equal(await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label"),
        `Line ${draft.split("\n").length}, column ${call.length - 2}`);
    };
    await positionOnCall();
    const manualCheck = browser.$("button=Check Kotlin draft");
    const diagnosticsStatus = () => manualCheck.$("..").$('[role="status"]');
    const awaitCleanDiagnostics = () => browser.waitUntil(async () => {
      const status = diagnosticsStatus();
      return await status.isDisplayed() && (await status.getText()) === "No diagnostics for this draft.";
    }, { timeout: 45_000, timeoutMsg: "The draft check did not publish its diagnostics" });
    if (check === "manual") {
      await awaitCleanDiagnostics();
      offset = (await readKotlinProjectTrace(lease)).length;
      await manualCheck.waitForEnabled();
      await manualCheck.click();
      assert.equal(await manualCheck.isEnabled(), false);
      await positionOnCall();
    }
    const readUpdates = async () => (await readKotlinProjectTrace(lease)).slice(offset);
    type Event = Awaited<ReturnType<typeof readUpdates>>[number];
    const isDraftQuery = ({ event, details }: Event, kind: string) =>
      event === "refactorkit.daemon.rpc.request" && details.method === "intelligence.query" &&
      details.params?.kind === kind && details.params.expectedDocumentSha256 === digest &&
      details.params.sourceAuthority?.kind === "immutable-editor-overlay";
    const isResponseTo = ({ event, details }: Event, request: Event) =>
      event === "refactorkit.daemon.rpc.response" && details.method === "intelligence.query" &&
      details.requestId === request.details.requestId;
    const isReadyResponseTo = (row: Event, request: Event) =>
      isResponseTo(row, request) && row.details.response?.result?.status === "ready" &&
      row.details.response.result.requestId === request.details.params?.requestId;
    let diagnostics: Event | undefined;
    await browser.waitUntil(async () => {
      const rows = await readUpdates();
      const request = rows.findIndex(row => isDraftQuery(row, "diagnostics"));
      if (request >= 0 && !rows.slice(request + 1).some(row => isResponseTo(row, rows[request]!))) {
        diagnostics = rows[request];
      }
      return diagnostics !== undefined;
    }, { timeout: 35_000, interval: 50, timeoutMsg: `The ${check} draft check did not reach RefactorKit` });
    assert.ok(diagnostics?.details.params?.requestId);
    const interrupted = diagnostics;
    await browser.keys(["F12"]);
    await browser.waitUntil(async () => {
      const rows = await readUpdates();
      const notification = rows.findIndex(({ event, details }) =>
        event === "refactorkit.daemon.rpc.cancel" && details.method === "intelligence.query" &&
        details.semanticRequestId === interrupted.details.params?.requestId && details.notificationWritten === true);
      if (notification < 0) return false;
      const cancelled = rows.findIndex((row, index) => index > notification &&
        isResponseTo(row, interrupted) && row.details.response?.error?.code === -32800);
      if (cancelled < 0) return false;
      const definition = rows.findIndex(row => isDraftQuery(row, "definition"));
      assert.ok(definition < 0 || definition > cancelled, "F12 must wait for the canceled analysis to finish");
      if (definition < 0) return false;
      const ready = rows.findIndex((row, index) => index > definition &&
        isReadyResponseTo(row, rows[definition]!));
      if (ready < 0) return false;
      const retry = rows.findIndex((row, index) => index > ready && isDraftQuery(row, "diagnostics"));
      return retry >= 0 && rows.some((row, index) => index > retry && isReadyResponseTo(row, rows[retry]!));
    }, { timeout: 90_000, interval: 100, timeoutMsg: "F12 and the retried draft check did not finish in order" });

    const line = draft.split("\n").indexOf(declaration) + 1;
    const column = declaration.indexOf("currentTarget") + 1;
    await browser.waitUntil(async () =>
      await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === `Line ${line}, column ${column}`,
    { timeout: 8_000, timeoutMsg: "F12 did not open the exact UTF-16 position in the draft" });
    await awaitCleanDiagnostics();
    await manualCheck.waitForEnabled();
    await surface.assertBuffer(file, draft);
    await surface.assertDirty(file, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
    await surface.discardUsingDisk(file, kotlin, { expectedBuffer: draft });
  });

function navigationCancellationFixture(kotlin: string, operation: keyof typeof navigationCancellationCommands) {
  const savedCall = kotlin.split("\n").find(line => line.endsWith("= other()"))!;
  const unchangedDraft = `${kotlin}\n// Search from the current buffer.\n`;
  if (operation === "implementation search" || operation === "type hierarchy") {
    const updatedAnchor = "interface CurrentContract";
    const resultLine = "class /* 😀 */ CurrentImplementation : CurrentContract";
    return {
      draft: unchangedDraft, revised: `${kotlin}\n${updatedAnchor}\n${resultLine}\n`,
      savedAnchor: "interface OldContract", draftAnchor: "interface OldContract", updatedAnchor,
      obsoleteLine: "class OldImplementation : OldContract", obsoleteName: "OldImplementation",
      resultLine, resultName: "CurrentImplementation", namedLinks: true,
      status: operation === "type hierarchy" ? /CurrentContract has 0 supertypes and 1 subtype/u
        : /1 direct implementation of CurrentContract/u,
    };
  }
  if (operation === "call hierarchy") {
    const resultLine = 'fun /* 😀 */ currentLeaf(): String = "new"';
    const updatedAnchor = "fun currentCaller(): String = currentRoot()";
    return {
      draft: unchangedDraft,
      revised: `${kotlin}\n${resultLine}\nfun currentRoot(): String = currentLeaf()\n${updatedAnchor}\n`,
      savedAnchor: oldCall, draftAnchor: oldCall, updatedAnchor,
      obsoleteLine: oldCallee, obsoleteName: "oldLeaf", resultLine, resultName: "currentLeaf", namedLinks: true,
      status: /currentRoot has 1 caller and 1 callee/u,
    };
  }
  const declaration = 'fun /* 😀 */ currentTarget(): String = "from the draft"';
  const draftAnchor = "fun navigationProbe(): String = /* 😀 */ other()";
  const updatedAnchor = draftAnchor.replace("other()", "currentTarget()");
  return {
    draft: `${kotlin}\n${declaration}\n${draftAnchor}\n`, revised: `${kotlin}\n${declaration}\n${updatedAnchor}\n`,
    savedAnchor: savedCall, draftAnchor, updatedAnchor, obsoleteLine: savedCall, obsoleteName: "other",
    resultLine: operation === "usage search" ? updatedAnchor : declaration, resultName: "currentTarget", namedLinks: false,
    status: /1 verified usage\. Results are partial\./u,
  };
}

Then<StoryWorld>(/^editing the Kotlin buffer cancels its (draft|saved) (definition|usage search|implementation search|type hierarchy|call hierarchy) and the editor opens the current result$/, { timeout: 155_000 },
  async function (authority: "draft" | "saved", operation: keyof typeof navigationCancellationCommands) {
    const { app, lease, kotlin, buildTool } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    const command = navigationCancellationCommands[operation];
    const fixture = navigationCancellationFixture(kotlin, operation);
    const lineOf = (text: string, line: string) => {
      const index = text.split("\n").indexOf(line);
      assert.notEqual(index, -1, `No Kotlin fixture line matches ${line}`);
      return index + 1;
    };
    const panelSelector = command.panel ? `section[aria-label="${command.panel}"]` : undefined;
    const resultPanel = panelSelector ? browser.$(panelSelector) : undefined;
    if (buildTool === "maven") {
      await browser.$('[role="tab"][aria-label="Project"]').click();
      const project = browser.$('section[aria-label="Java project context"]');
      await project.$("button=Synchronize project").click();
      await browser.waitUntil(async () => (await project.getText()).includes("maven-effective-v1 · available"),
        { timeout: 30_000, timeoutMsg: "Maven did not synchronize the project for navigation" });
    } else {
      await openKotlinGradleSettings(app);
      await evaluateKotlinGradleProject(app);
    }
    const collapseBottom = browser.$('button[aria-label="Collapse bottom panel"]');
    if (await collapseBottom.isDisplayed()) await collapseBottom.click();
    if (authority === "draft") await surface.replace(file, fixture.draft);
    await surface.assertDirty(file, authority === "draft");
    await browser.$('[role="tab"][aria-label="Structure"]').click();
    await browser.$('section[aria-label="Kotlin Structure"]').$("button=Read Kotlin declarations").waitForEnabled({ timeout: 15_000 });
    await browser.$('[role="tab"][aria-label="Files"]').click();
    const firstText = authority === "draft" ? fixture.draft : kotlin;
    const firstAnchor = authority === "draft" ? fixture.draftAnchor : fixture.savedAnchor;
    await placeOnCall(app, lineOf(firstText, firstAnchor), file, firstText);
    const traceOffset = (await readKotlinProjectTrace(lease)).length;
    const updates = async () => (await readKotlinProjectTrace(lease)).slice(traceOffset);
    await browser.keys([...command.shortcut]);
    let request: Awaited<ReturnType<typeof updates>>[number]["details"] | undefined;
    await browser.waitUntil(async () => {
      request = (await updates()).find(row => row.event === "refactorkit.daemon.rpc.request" &&
        row.details.method === "intelligence.query" && row.details.params?.kind === command.kind &&
        row.details.params.requestId?.startsWith(`kotlin-${command.requestPrefix}-`) &&
        (operation !== "call hierarchy" || row.details.params.direction === "outgoing"))?.details;
      const notice = panelSelector ? browser.$(`${panelSelector} [role="status"]`) : kotlinDefinitionNotice(app);
      if (!request && await notice.isExisting()) {
        const message = await notice.getText();
        if (message && !/^(?:Finding |Resolving Kotlin definition)/u.test(message)) throw new Error(message);
      }
      return request !== undefined;
    }, { timeout: 35_000, interval: 50, timeoutMsg: `The first Kotlin ${operation} did not reach the daemon` });
    assert.ok(request?.params?.requestId);
    assert.equal(request.params.sourceAuthority?.kind, authority === "draft" ? "immutable-editor-overlay" : "saved-snapshot");
    const semanticRequestId = request.params.requestId;
    await browser.keys(["x"]);
    await browser.waitUntil(async () => {
      const rows = await updates();
      const cancelled = rows.findIndex(row => row.event === "refactorkit.daemon.rpc.cancel" &&
        row.details.semanticRequestId === semanticRequestId && row.details.notificationWritten === true);
      return cancelled >= 0 && rows.slice(cancelled + 1).some(row => row.event === "refactorkit.daemon.rpc.response" &&
        row.details.method === "intelligence.query" && row.details.requestId === request?.requestId &&
        row.details.response?.error?.code === -32800);
    }, { timeout: 20_000, timeoutMsg: `RefactorKit did not acknowledge cancellation of the obsolete Kotlin ${operation}` });
    assert.equal(await surface.tab(remote).isExisting(), false);

    const obsoleteLine = lineOf(kotlin, fixture.obsoleteLine);
    const obsoleteColumn = fixture.obsoleteLine.indexOf(fixture.obsoleteName) + 1;
    const obsoleteLabel = fixture.namedLinks ? `${fixture.obsoleteName} · ` : "";
    const obsoleteResult = `button=${obsoleteLabel}${file}:${obsoleteLine}:${obsoleteColumn}`;
    if (resultPanel && await resultPanel.isExisting()) assert.equal(await resultPanel.$(obsoleteResult).isExisting(), false);

    await surface.replace(file, fixture.revised);
    await placeOnCall(app, lineOf(fixture.revised, fixture.updatedAnchor), file, fixture.revised);
    await browser.keys([...command.shortcut]);
    const targetLine = lineOf(fixture.revised, fixture.resultLine);
    const targetColumn = fixture.resultLine.indexOf(fixture.resultName) + 1;
    if (resultPanel) {
      await resultPanel.waitForDisplayed({ timeout: 10_000 });
      const resultName = fixture.namedLinks ? `${fixture.resultName} · ` : "";
      const result = resultPanel.$(`button=${resultName}${file}:${targetLine}:${targetColumn}`);
      await result.waitForDisplayed({ timeout: 35_000 });
      assert.match(await resultPanel.$('[role="status"]').getText(), fixture.status);
      assert.equal(await resultPanel.$(obsoleteResult).isExisting(), false);
      await result.click();
    }
    await browser.waitUntil(async () => await surface.tab(file).getAttribute("aria-selected") === "true" &&
      await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") ===
        `Line ${targetLine}, column ${targetColumn}`,
    { timeout: 35_000, timeoutMsg: `The next Kotlin ${operation} did not open the current result` });
    assert.equal(await surface.tab(remote).isExisting(), false);
    await surface.focus(file);
    await browser.keys(["Control", "Home"]);
    await surface.discardUsingDisk(file, kotlin, { expectedBuffer: fixture.revised });
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
  });

function scriptNavigationCancellationFixture(operation: keyof typeof navigationCancellationCommands) {
  if (operation === "implementation search" || operation === "type hierarchy") {
    const savedAnchor = "interface OldContract";
    const currentAnchor = "interface CurrentContract";
    const oldTarget = "class OldImplementation : OldContract";
    const currentTarget = "class /* 😀 */ CurrentImplementation : CurrentContract";
    return {
      saved: `${savedAnchor}\n${oldTarget}\n`, revised: `\n\n${currentAnchor}\n${currentTarget}\n`,
      savedAnchor, currentAnchor, oldTarget, currentTarget, oldName: "OldImplementation", currentName: "CurrentImplementation",
      namedLinks: true, status: operation === "type hierarchy" ? /CurrentContract has 0 supertypes and 1 subtype/u
        : /1 direct implementation of CurrentContract/u,
    };
  }
  if (operation === "call hierarchy") {
    const savedAnchor = "fun initialCaller(): Int = initialValue()";
    const currentAnchor = "fun currentCaller(): Int = currentValue()";
    const oldTarget = "fun initialLeaf(): Int = 41";
    const currentTarget = "fun /* 😀 */ currentLeaf(): Int = 42";
    return {
      saved: `${oldTarget}\nfun initialValue(): Int = initialLeaf()\n${savedAnchor}\n`,
      revised: `\n\n${currentTarget}\nfun currentValue(): Int = currentLeaf()\n${currentAnchor}\n`,
      savedAnchor, currentAnchor, oldTarget, currentTarget, oldName: "initialLeaf", currentName: "currentLeaf",
      namedLinks: true, status: /currentValue has 1 caller and 1 callee/u,
    };
  }
  const savedAnchor = "val result = /* 😀 */ initialValue()";
  const currentAnchor = "val result = /* 😀 */ currentValue()";
  const currentDeclaration = "fun /* 😀 */ currentValue(): Int = 42";
  return {
    saved: scriptSource, revised: `\n\n${currentDeclaration}\n${currentAnchor}\n`,
    savedAnchor, currentAnchor, oldTarget: savedAnchor,
    currentTarget: operation === "definition" ? currentDeclaration : currentAnchor,
    oldName: "initialValue", currentName: "currentValue",
    namedLinks: false, status: /1 verified usage\. Results are partial\./u,
  };
}

const scriptCursorCommands = {
  completion: { kind: "completion", keys: ["Control", "Space"] },
  hover: { kind: "hover", keys: ["Control", "k"] },
  "signature help": { kind: "signatureHelp", keys: ["Control", "Shift", "Space"] },
} as const;

function scriptCursorCancellationFixture(operation: keyof typeof scriptCursorCommands) {
  const declarations = operation === "completion"
    ? "fun oldValue(): Int = 41\nfun currentValue(): Int = 42\n"
    : "fun render(value: Int, add: Int): Int = value + add\n" +
      "fun render(text: String, count: Int): Int = text.length + count\n";
  const oldCall = operation === "completion" ? "ol()" : "render(41, 1)";
  const newCall = operation === "completion" ? "cu()" : 'render("x", 1)';
  const initialLine = `val result = /* 😀 */ ${oldCall}`;
  const revisedLine = `val result = /* 😀 */ ${newCall}`;
  return {
    saved: `${declarations}${initialLine}\n`, revised: `\n\n${declarations}${revisedLine}\n`,
    initialLine, revisedLine,
  };
}

Given<StoryWorld>("the packaged editor has a standalone Kotlin script with {string} at the cursor", { timeout: 60_000 },
  async function (operation: keyof typeof scriptCursorCommands) {
    await prepare(this, { standaloneScript: scriptCursorCancellationFixture(operation).saved });
    const { app } = session(this);
    await app.browser().$("button=Check saved Kotlin script").waitForEnabled({ timeout: 20_000 });
  });

Given<StoryWorld>("the packaged editor has a standalone Kotlin script for {string}", { timeout: 60_000 },
  async function (operation: keyof typeof navigationCancellationCommands | "diagnostic check" | "outline read") {
    const script = operation === "diagnostic check" || operation === "outline read"
      ? scriptSource : scriptNavigationCancellationFixture(operation).saved;
    await prepare(this, { standaloneScript: script });
    const { app } = session(this);
    await app.browser().$("button=Check saved Kotlin script").waitForEnabled({ timeout: 20_000 });
  });

Given<StoryWorld>("the packaged editor has just opened a saved standalone Kotlin script", { timeout: 60_000 },
  async function () {
    await prepare(this, { standaloneScript: scriptSource });
  });

Given<StoryWorld>("the packaged editor has just opened a Kotlin {word} for declaration search", { timeout: 60_000 },
  async function (kind: string) {
    assert(kind === "project" || kind === "script");
    await prepare(this, kind === "script" ? { standaloneScript: scriptSource } : { reciprocal: true });
  });

async function openKotlinOutlineMatch(app: NativeDesktopApplication, activePath: string, text: string, name: string) {
  const editor = new NativeEditorSurface(app);
  const browser = app.browser();
  await editor.focus(activePath);
  await browser.keys(["Control", "Shift", "o"]);
  const panel = browser.$('section[aria-label="Kotlin Structure"]');
  const filter = panel.$('[aria-label="Filter Kotlin declarations"]');
  await filter.waitForDisplayed({ timeout: 50_000 });
  await browser.waitUntil(async () => await browser.execute(() =>
    document.activeElement?.getAttribute("aria-label") === "Filter Kotlin declarations"),
  { timeout: 10_000, timeoutMsg: "The Kotlin outline shortcut did not focus the declaration filter" });
  await filter.setValue(name);
  const result = panel.$(`button[aria-label="Open function ${name}"]`);
  await result.waitForDisplayed({ timeout: 50_000 });
  await browser.keys(["Enter"]);
  const declaration = text.split("\n").find(line => line.includes(`fun ${name}(`));
  assert(declaration);
  await assertKotlinNavigationCursor(app, text, declaration, name);
}

When<StoryWorld>("the person filters and opens the saved Kotlin declaration with the outline shortcut",
  { timeout: 80_000 }, async function () {
    const { app, kotlin } = session(this);
    const script = kotlin === scriptSource;
    await openKotlinOutlineMatch(app, script ? scriptFile : file, kotlin, script ? "initialValue" : "suffix");
  });

Then<StoryWorld>("the outline shortcut opens the moved declaration in the draft and Undo restores the buffer",
  { timeout: 100_000 }, async function () {
    const { app, lease, kotlin } = session(this);
    const script = kotlin === scriptSource;
    const activePath = script ? scriptFile : file;
    const editor = new NativeEditorSurface(app);
    const browser = app.browser();
    const draft = "\n" + kotlin;
    await editor.focus(activePath);
    await browser.keys(["Control", "Home"]);
    await browser.keys(["Enter"]);
    await editor.assertBuffer(activePath, draft);
    await openKotlinOutlineMatch(app, activePath, draft, script ? "initialValue" : "suffix");
    await editor.assertDirty(activePath, true);
    await editor.focus(activePath);
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(activePath, kotlin);
    await editor.assertDirty(activePath, false);
    assert.equal(await readFile(path.join(lease.paths.workspace, activePath), "utf8"), kotlin);
    for (const classes of ["target/classes", "build/classes"])
      await assert.rejects(access(path.join(lease.paths.workspace, classes)), { code: "ENOENT" });
    await app.closeNativeWindow();
    await app.assertExited();
  });

When<StoryWorld>("the person opens the saved script declaration with F12", { timeout: 70_000 }, async function () {
  const { app } = session(this);
  const editor = new NativeEditorSurface(app);
  await placeOnCall(app, 2, scriptFile, scriptSource);
  await app.browser().keys(["F12"]);
  const target = scriptSource.split("\n")[0]!;
  await assertKotlinNavigationCursor(app, scriptSource, target, "initialValue");
  assert.equal(await editor.tab(scriptFile).getAttribute("aria-selected"), "true");
  await editor.assertDirty(scriptFile, false);
});

Then<StoryWorld>("Find Usages opens the shifted call in the script draft and Undo restores the buffer", { timeout: 90_000 },
  async function () {
    const { app, lease } = session(this);
    const editor = new NativeEditorSurface(app);
    const browser = app.browser();
    const draft = "\n" + scriptSource;
    await editor.focus(scriptFile);
    await browser.keys(["Control", "Home"]);
    await browser.keys(["Enter"]);
    await editor.assertBuffer(scriptFile, draft);
    await editor.assertDirty(scriptFile, true);
    await selectKotlinNavigationName(app, "initialValue", scriptFile);
    await browser.keys(["Control", "Alt", "r"]);
    const call = scriptSource.split("\n")[1]!;
    const column = call.indexOf("initialValue") + 1;
    const panel = browser.$('section[aria-label="Kotlin Usages"]');
    const result = panel.$(`button=${scriptFile}:3:${column}`);
    await result.waitForDisplayed({ timeout: 55_000 });
    const status = await panel.$('[role="status"]').getText();
    assert.match(status, /1 verified usage\. Results are partial\./u);
    assert.match(status, /this Kotlin script draft\./u);
    await result.click();
    await assertKotlinNavigationCursor(app, draft, call, "initialValue");
    await editor.focus(scriptFile);
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(scriptFile, scriptSource);
    await editor.assertDirty(scriptFile, false);
    assert.equal(await readFile(path.join(lease.paths.workspace, scriptFile), "utf8"), scriptSource);
    for (const classes of ["target/classes", "build/classes"])
      await assert.rejects(access(path.join(lease.paths.workspace, classes)), { code: "ENOENT" });
    await app.closeNativeWindow();
    await app.assertExited();
  });

async function cancelScriptReadOnEdit(
  app: NativeDesktopApplication,
  lease: NativeScenarioEnvironmentLease,
  authority: "draft" | "saved",
  matchesCommand: (params: Awaited<ReturnType<typeof readKotlinProjectTrace>>[number]["details"]["params"]) => boolean,
  start: () => Promise<unknown>,
  edit: () => Promise<unknown>,
  verifyStatus?: () => Promise<void>,
) {
  const offset = (await readKotlinProjectTrace(lease)).length;
  const readUpdates = async () => (await readKotlinProjectTrace(lease)).slice(offset);
  const browser = app.browser();
  await start();
  let firstRequest: Awaited<ReturnType<typeof readUpdates>>[number]["details"] | undefined;
  await browser.waitUntil(async () => {
    firstRequest = (await readUpdates()).find(row => row.event === "refactorkit.daemon.rpc.request" &&
      row.details.method === "kotlin.script.query" && matchesCommand(row.details.params))?.details;
    if (!firstRequest) await verifyStatus?.();
    return firstRequest !== undefined;
  }, { timeout: 35_000, interval: 50, timeoutMsg: "The first standalone script query did not reach RefactorKit" });
  assert.ok(firstRequest?.params?.requestId);
  assert.equal(firstRequest.params.sourceAuthority?.kind, authority === "draft" ? "immutable-editor-overlay" : "saved-snapshot");
  const { requestId } = firstRequest;
  const semanticRequestId = firstRequest.params.requestId;
  await edit();
  await browser.waitUntil(async () => {
    const rows = await readUpdates();
    const cancelled = rows.findIndex(row => row.event === "refactorkit.daemon.rpc.cancel" &&
      row.details.method === "kotlin.script.query" && row.details.semanticRequestId === semanticRequestId &&
      row.details.notificationWritten === true);
    return cancelled >= 0 && rows.slice(cancelled + 1).some(row => row.event === "refactorkit.daemon.rpc.response" &&
      row.details.method === "kotlin.script.query" && row.details.requestId === requestId &&
      row.details.response?.error?.code === -32800);
  }, { timeout: 20_000, timeoutMsg: "RefactorKit did not acknowledge cancellation of the obsolete script query" });
  return { readUpdates, semanticRequestId };
}

Then<StoryWorld>(/^editing the script cancels its (draft|saved) (definition|usage search|implementation search|type hierarchy|call hierarchy) and opens the current result$/,
  { timeout: 155_000 }, async function (authority: "draft" | "saved", operation: keyof typeof navigationCancellationCommands) {
    const { app, lease, kotlin } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    const command = navigationCancellationCommands[operation];
    const fixture = scriptNavigationCancellationFixture(operation);
    const { revised } = fixture;
    const draft = `\n${kotlin}`;
    const firstText = authority === "draft" ? draft : kotlin;
    const lineOf = (text: string, line: string) => {
      const index = text.split("\n").indexOf(line);
      assert.notEqual(index, -1, `No script fixture line matches ${line}`);
      return index + 1;
    };
    const nativePanel = command.panel ? browser.$(`section[aria-label="${command.panel}"]`) : undefined;
    const obsoleteColumn = fixture.oldTarget.indexOf(fixture.oldName) + 1;
    const obsoleteLabel = fixture.namedLinks ? `${fixture.oldName} · ` : "";
    const obsoleteResult = `button=${obsoleteLabel}${scriptFile}:${lineOf(firstText, fixture.oldTarget)}:${obsoleteColumn}`;
    const matchesCommand = (params: { kind?: string; direction?: string } | undefined) =>
      params?.kind === command.kind && (operation !== "call hierarchy" || params.direction === "outgoing");

    if (authority === "draft") await surface.replace(scriptFile, draft);
    await placeOnCall(app, lineOf(firstText, fixture.savedAnchor), scriptFile, firstText);
    const { readUpdates, semanticRequestId } = await cancelScriptReadOnEdit(
      app, lease, authority, matchesCommand,
      () => browser.keys([...command.shortcut]),
      () => browser.keys(["x"]),
      operation === "definition" ? async () => {
        const notice = kotlinDefinitionNotice(app);
        const message = await notice.isDisplayed() ? await notice.getText() : "";
        if (message && message !== "Resolving Kotlin definition…") throw new Error(message);
      } : undefined,
    );

    if (nativePanel && await nativePanel.isExisting()) assert.equal(await nativePanel.$(obsoleteResult).isExisting(), false);
    await surface.replace(scriptFile, revised);
    await placeOnCall(app, lineOf(revised, fixture.currentAnchor), scriptFile, revised);
    await browser.keys([...command.shortcut]);
    await browser.waitUntil(async () => {
      const rows = await readUpdates();
      const retry = rows.findIndex(row => row.event === "refactorkit.daemon.rpc.request" &&
        row.details.method === "kotlin.script.query" && matchesCommand(row.details.params) &&
        row.details.params?.requestId !== semanticRequestId &&
        row.details.params?.sourceAuthority?.kind === "immutable-editor-overlay");
      return retry >= 0 && rows.slice(retry + 1).some(row => row.event === "refactorkit.daemon.rpc.response" &&
        row.details.method === "kotlin.script.query" && row.details.requestId === rows[retry].details.requestId &&
        row.details.response?.result?.status === "ready");
    }, { timeout: 35_000, timeoutMsg: "RefactorKit did not resolve the replacement standalone script query" });
    const line = lineOf(revised, fixture.currentTarget);
    const column = fixture.currentTarget.indexOf(fixture.currentName) + 1;
    if (nativePanel) {
      const name = fixture.namedLinks ? `${fixture.currentName} · ` : "";
      const result = nativePanel.$(`button=${name}${scriptFile}:${line}:${column}`);
      await result.waitForDisplayed({ timeout: 35_000 });
      assert.match(await nativePanel.$('[role="status"]').getText(), fixture.status);
      assert.equal(await nativePanel.$(obsoleteResult).isExisting(), false);
      await result.click();
    }
    await browser.waitUntil(async () =>
      await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === `Line ${line}, column ${column}`,
    { timeout: 35_000, timeoutMsg: "The next standalone script query did not open the current result" });
    await surface.assertBuffer(scriptFile, revised);
    await surface.assertDirty(scriptFile, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, scriptFile), "utf8"), kotlin);
    await surface.discardUsingDisk(scriptFile, kotlin, { expectedBuffer: revised });
    await app.closeNativeWindow();
    await app.assertExited();
  });

Then<StoryWorld>(/^editing the script cancels its (draft|saved) (diagnostic check|outline read) and shows the updated buffer$/,
  { timeout: 155_000 }, async function (authority: "draft" | "saved", operation: "diagnostic check" | "outline read") {
    const { app, lease, kotlin } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    const draft = authority === "draft";
    const diagnostic = operation === "diagnostic check";
    const initial = draft ? `\n${kotlin}` : kotlin;
    if (draft) await surface.replace(scriptFile, initial);
    const panel = browser.$('section[aria-label="Kotlin Structure"]');
    const diagnosticButton = (isDraft: boolean) => browser.$(isDraft
      ? "button=Check Kotlin script draft" : "button=Check saved Kotlin script");
    if (diagnostic) {
      const check = diagnosticButton(draft);
      await check.waitForEnabled();
      await check.click();
      const expected = draft ? "No diagnostics for this draft." : "No diagnostics for this saved file.";
      await browser.waitUntil(async () => {
        const status = diagnosticButton(draft).$("..").$('[role="status"]');
        return await status.isDisplayed() && (await status.getText()) === expected;
      }, { timeout: 35_000, timeoutMsg: "The initial script diagnostics did not settle" });
    } else {
      await browser.$('[role="tab"][aria-label="Structure"]').click();
    }
    const read = diagnostic ? diagnosticButton(draft) : panel.$("button=Read Kotlin declarations");
    await read.waitForEnabled();
    await cancelScriptReadOnEdit(app, lease, authority,
      params => params?.kind === (diagnostic ? "diagnostics" : "outline"),
      () => read.click(),
      async () => {
        await surface.focus(scriptFile);
        await browser.keys(["x"]);
      },
    );
    const name = diagnostic ? "unresolvedAfterEdit" : "newDeclaration";
    const line = diagnostic ? `val result = /* 😀 */ ${name}()` : `fun /* 😀 */ ${name}(): Int = 42`;
    const revised = `\n\n${line}\n`;
    await surface.replace(scriptFile, revised);
    const column = line.indexOf(name) + 1;
    if (diagnostic) {
      const expand = browser.$('button[aria-label="Expand bottom panel"]');
      if (await expand.isDisplayed()) await expand.click();
      await browser.$('[role="tab"][aria-label^="Problems"]').click();
      const problems = browser.$('section[aria-label="Problems"]');
      const marker = problems.$(`[role="treeitem"][aria-label*="${name}"][aria-label*="${scriptFile}, line 3, column ${column}, provider Kotlin"]`);
      await marker.waitForDisplayed({ timeout: 40_000 });
      assert.equal((await problems.$$(`[role="treeitem"][aria-label*="${scriptFile}, line "][aria-label*="provider Kotlin"]`).getElements()).length, 1);
      await marker.click();
    } else {
      await read.waitForEnabled();
      await read.click();
      const symbol = panel.$(`button[aria-label="Open function ${name}"]`);
      await symbol.waitForDisplayed({ timeout: 35_000 });
      assert.equal(await panel.$('button[aria-label="Open function initialValue"]').isExisting(), false);
      await symbol.click();
    }
    await browser.waitUntil(async () =>
      await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === `Line 3, column ${column}`,
    { timeout: 15_000, timeoutMsg: "The current script result did not reveal the exact UTF-16 position" });
    await surface.assertBuffer(scriptFile, revised);
    await surface.assertDirty(scriptFile, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, scriptFile), "utf8"), kotlin);
    await surface.discardUsingDisk(scriptFile, kotlin, { expectedBuffer: revised });
    await app.closeNativeWindow();
    await app.assertExited();
  });

Then<StoryWorld>(/^the standalone script cancels obsolete (completion|hover|signature help) in the (draft|saved) buffer$/,
  { timeout: 155_000 }, async function (operation: keyof typeof scriptCursorCommands, authority: "draft" | "saved") {
    const { app, lease, kotlin } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    const command = scriptCursorCommands[operation];
    const { revised, initialLine, revisedLine } = scriptCursorCancellationFixture(operation);
    const initial = authority === "draft" ? `\n${kotlin}` : kotlin;
    if (authority === "draft") await surface.replace(scriptFile, initial);
    const position = async (text: string, anchor: string) => {
      const row = text.split("\n").indexOf(anchor) + 1;
      assert(row > 0);
      const column = operation === "hover" ? anchor.indexOf("render") + 2 : anchor.length - 1;
      await surface.focus(scriptFile);
      await browser.keys(["Control", "Home"]);
      for (let line = 1; line < row; line++) await browser.keys(["ArrowDown"]);
      await browser.keys(["End"]);
      for (let offset = column; offset <= anchor.length; offset++) await browser.keys(["ArrowLeft"]);
      assert.equal(await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label"),
        `Line ${row}, column ${column}`);
    };
    const trigger = async () => {
      await browser.keys([...command.keys]);
      if (operation === "hover") await browser.keys(["Control", "i"]);
    };
    await position(initial, initialLine);
    await cancelScriptReadOnEdit(app, lease, authority, params => params?.kind === command.kind, trigger,
      () => browser.keys([operation === "hover" ? "x" : "ArrowLeft"]));
    if (operation !== "hover") await surface.assertBuffer(scriptFile, initial);
    await browser.keys(["Escape"]);
    await surface.replace(scriptFile, revised);
    await position(revised, revisedLine);
    await trigger();
    let expectedBuffer = revised;
    if (operation === "completion") {
      const widget = browser.$(".suggest-widget.visible");
      await widget.waitForDisplayed({ timeout: 35_000 });
      const proposal = widget.$('.monaco-list-row[aria-label*="currentValue"]');
      await proposal.waitForDisplayed({ timeout: 35_000 });
      assert.equal(await widget.$('.monaco-list-row[aria-label*="oldValue"]').isExisting(), false);
      await proposal.click();
      expectedBuffer = revised.replace("cu()", "currentValue()");
    } else {
      const selector = operation === "hover" ? ".monaco-hover" : ".parameter-hints-widget";
      await browser.waitUntil(async () => (await surface.visibleWidgetText(selector)).includes("text: kotlin.String"),
        { timeout: 35_000, timeoutMsg: "The updated script assistance did not resolve the String overload" });
      assert.doesNotMatch(await surface.visibleWidgetText(selector), /value: kotlin\.Int/u);
      if (operation === "signature help") {
        assert.equal((await surface.visibleWidgetText(`${selector} .parameter.active`)).trim(), "count: kotlin.Int");
      }
      await browser.keys(["Escape"]);
    }
    await surface.assertBuffer(scriptFile, expectedBuffer);
    await surface.assertDirty(scriptFile, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, scriptFile), "utf8"), kotlin);
    await surface.discardUsingDisk(scriptFile, kotlin, { expectedBuffer });
    await app.closeNativeWindow();
    await app.assertExited();
  });

When<StoryWorld>("the person presses F12 on the saved Kotlin call", async function () {
  const { app } = session(this);
  await placeOnCall(app);
  const browser = app.browser();
  await browser.keys(["F12"]);
});

Then<StoryWorld>("the Kotlin editor moves to the exact declaration without changing the source", { timeout: 35_000 }, async function () {
  const { app, lease, kotlin } = session(this);
  const browser = app.browser();
  let lastNotice = "";
  try {
    await browser.waitUntil(async () => {
      const status = browser.$('[role="status"][aria-label="Kotlin Go to Definition"]');
      if (await status.isExisting()) {
        const message = await status.getText();
        if (message) lastNotice = message;
        if (message && message !== "Resolving Kotlin definition…" && message !== "Waiting for RefactorKit capability discovery…")
          throw new Error(message);
      }
      return (await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label")) === "Line 4, column 17";
    }, { timeout: 30_000 });
  } catch (error) {
    const position = await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label");
    const focus = await browser.execute(() => document.activeElement?.outerHTML.slice(0, 250));
    throw new Error(`The editor did not reveal the exact Kotlin declaration. Cursor: ${position}. Notice: ${lastNotice || "none"}. Focus: ${focus}.`, { cause: error });
  }
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
});

async function waitForUnresolvedKotlinDraft(app: NativeDesktopApplication) {
  const browser = app.browser();
  const notice = browser.$('[role="status"][aria-label="Kotlin Go to Definition"]');
  let message = "";
  await browser.waitUntil(async () => {
    message = await notice.isDisplayed() ? await notice.getText() : "";
    return message !== "" && message !== "Resolving Kotlin definition…";
  }, { timeout: 60_000, timeoutMsg: "Go to Definition did not report the unresolved Kotlin call" });
  assert.match(message, /Save the modified Java and Kotlin files|No Kotlin declaration could be verified (?:in the current drafts|at the cursor)|Kotlin Go to Definition is unavailable for these drafts/u);
}

When<StoryWorld>("the person mistypes the Kotlin call without saving", async function () {
  const { app } = session(this);
  const surface = new NativeEditorSurface(app);
  await placeOnCall(app);
  await app.browser().keys(["x"]);
  await surface.assertDirty(file, true);
});

When<StoryWorld>("the person searches for usages of the saved Kotlin function", async function () {
  const { app } = session(this);
  await new NativeEditorSurface(app).focus(file);
  await app.browser().keys(["Control", "Alt", "r"]);
});

Then<StoryWorld>("the editor opens the exact Kotlin call from the partial results and preserves the saved source", { timeout: 80_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const panel = browser.$('section[aria-label="Kotlin Usages"]');
  const line = 3;
  const column = source.split("\n")[line - 1]!.indexOf("suffix") + 1;
  const result = panel.$(`button=${file}:${line}:${column}`);
  await result.waitForDisplayed({ timeout: 60_000 });
  assert.match(await panel.$('[role="status"]').getText(), /Results are partial/u);
  await result.click();
  await browser.waitUntil(async () =>
    await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") === `Line ${line}, column ${column}`,
  { timeout: 10_000, timeoutMsg: "Find Usages did not open the exact Kotlin call" });
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source);
  await app.closeNativeWindow();
});

const productionUsagesCoverage = "Includes Kotlin usages in this module’s production and test sources.";

Given<StoryWorld>("the packaged Kotlin editor has a {word} {word} project with Kotlin production and test sources",
  { timeout: 290_000 }, async function (buildState: "cold" | "warm", buildTool: "Maven" | "Gradle") {
    assert(buildState === "cold" || buildState === "warm");
    assert(buildTool === "Maven" || buildTool === "Gradle");
    const gradleRepository = buildTool === "Gradle" ? gradleInputs().repository : undefined;
    await prepare(this, { testBuildState: buildState, gradleRepository });
    if (gradleRepository) {
      const { app } = session(this);
      await openKotlinGradleSettings(app);
      await evaluateKotlinGradleProject(app, testKotlinFile);
    }
  });

When<StoryWorld>("the person searches for production usages from the {word} Kotlin test",
  { timeout: 30_000 }, async function (authority: "saved" | "draft") {
    assert(authority === "saved" || authority === "draft");
    const { app, kotlin } = session(this);
    if (authority === "draft") await new NativeEditorSurface(app).replace(testKotlinFile, `\n${kotlin}`);
    await searchFromKotlinTest(app, authority === "draft" ? 3 : 2, kotlin.split("\n")[1]!, "offset");
  });

async function searchFromKotlinTest(app: NativeDesktopApplication, line: number, text: string, token: string) {
  const browser = app.browser();
  const column = text.indexOf(token) + 2;
  assert(column >= 2 && column <= text.length);
  await new NativeEditorSurface(app).focus(testKotlinFile);
  await browser.keys(["Control", "Home"]);
  for (let row = 1; row < line; row++) await browser.keys(["ArrowDown"]);
  await browser.keys(["End"]);
  for (let offset = column; offset <= text.length; offset++) await browser.keys(["ArrowLeft"]);
  assert.equal(await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label"),
    `Line ${line}, column ${column}`);
  await browser.keys(["Control", "Alt", "r"]);
}

Then<StoryWorld>("Find Usages describes the broader scope and opens the exact production and {word} test calls",
  { timeout: 100_000 }, async function (authority: "saved" | "draft") {
    const { app, kotlin } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    const panel = browser.$('section[aria-label="Kotlin Usages"]');
    const testLine = authority === "draft" ? 3 : 2;
    const testColumn = kotlin.split("\n")[1]!.indexOf("offset") + 1;
    const savedMain = mavenTestSources[productionKotlinFile]!;
    const mainColumn = savedMain.split("\n")[4]!.indexOf("offset") + 1;
    const status = panel.$('[role="status"]');
    await browser.waitUntil(async () => await status.isDisplayed() &&
      (await status.getText()).includes(productionUsagesCoverage),
    { timeout: 70_000, timeoutMsg: "Find Usages did not display the verified production and test scope" });
    assert.match(await status.getText(), /Results are partial/u);
    if (authority === "draft") assert.equal(await panel.$(`button=${testKotlinFile}:2:${testColumn}`).isExisting(), false);
    for (const [filePath, line, column] of [
      [productionKotlinFile, 5, mainColumn], [testKotlinFile, testLine, testColumn],
    ] as const) {
      await panel.$(`button=${filePath}:${line}:${column}`).click();
      await browser.waitUntil(async () => await surface.tab(filePath).getAttribute("aria-selected") === "true" &&
        await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label") ===
          `Line ${line}, column ${column}`,
      { timeout: 10_000, timeoutMsg: `Find Usages did not reveal the exact offset call in ${filePath}` });
    }
    await surface.assertBuffer(testKotlinFile, authority === "draft" ? `\n${kotlin}` : kotlin);
    await surface.assertDirty(testKotlinFile, authority === "draft");
  });

Then<StoryWorld>("a test-only search describes the {word} test scope and preserves the {word} project",
  { timeout: 100_000 }, async function (authority: "saved" | "draft", buildState: "cold" | "warm") {
    const { app, lease, kotlin, buildTool } = session(this);
    const browser = app.browser();
    const panel = browser.$('section[aria-label="Kotlin Usages"]');
    const status = panel.$('[role="status"]');
    const draft = authority === "draft";
    const text = kotlin.split("\n")[2]!;
    const line = draft ? 4 : 3;
    await searchFromKotlinTest(app, line, text, "ownTestHelper");
    const scope = draft ? "Includes Kotlin drafts in this test source set." : "Search covers the selected Kotlin test source set.";
    await browser.waitUntil(async () => await status.isDisplayed() && (await status.getText()).includes(scope),
      { timeout: 70_000, timeoutMsg: "Find Usages did not display the verified test-only scope" });
    assert.match(await status.getText(), /Results are partial/u);
    const column = text.indexOf("ownTestHelper") + 1;
    await panel.$(`button=${testKotlinFile}:${line}:${column}`).waitForDisplayed();
    assert.equal(await panel.$(`button*=${productionKotlinFile}:`).isExisting(), false);
    const surface = new NativeEditorSurface(app);
    if (draft) await surface.discardUsingDisk(testKotlinFile, kotlin, { expectedBuffer: `\n${kotlin}` });
    for (const [filePath, content] of Object.entries(testUsageProjectFiles(buildTool === "gradle" ? gradleInputs().repository : undefined))) {
      assert.equal(await readFile(path.join(lease.paths.workspace, filePath), "utf8"), content);
    }
    const output = buildTool === "gradle" ? "app/build/classes/kotlin/main" : "app/target/classes";
    const classes = path.join(lease.paths.workspace, output, "fixture/MainValues.class");
    if (buildState === "cold") await assert.rejects(access(classes), { code: "ENOENT" });
    else assert.equal((await readFile(classes)).readUInt32BE(0), 0xcafebabe);
    await app.closeNativeWindow();
  });

Then<StoryWorld>("the saved outline is withdrawn and navigation leaves the unresolved call in place", { timeout: 80_000 },
  async function () {
    const { app, lease, kotlin } = session(this);
    const browser = app.browser();
    const surface = new NativeEditorSurface(app);
    const symbol = browser.$('section[aria-label="Kotlin Structure"] button[aria-label="Open function suffix"]');
    await browser.waitUntil(async () => !(await symbol.isExisting()), {
      timeout: 8_000, timeoutMsg: "The saved Kotlin outline remained visible after editing",
    });
    const cursor = browser.$('[data-testid="editor-cursor-position"]');
    const before = await cursor.getAttribute("aria-label");
    await browser.keys(["F12"]);
    await waitForUnresolvedKotlinDraft(app);
    assert.equal(await cursor.getAttribute("aria-label"), before);
    await surface.assertDirty(file, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), kotlin);
    await browser.keys(["Control", "z"]);
    await surface.assertDirty(file, false);
  });

When<StoryWorld>("the person saves an unresolved Kotlin call and checks the file", async function () {
  const { app, lease } = session(this);
  const surface = new NativeEditorSurface(app);
  await placeOnCall(app);
  await app.browser().keys(["x"]);
  await surface.save(file);
  await surface.assertDirty(file, false);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source.replace("= suffix()", "= suffixx()"));
  await app.browser().$("button=Check saved Kotlin").click();
});

Then<StoryWorld>("the Kotlin diagnostic identifies its line in the editor and Problems", { timeout: 90_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const status = browser.$("button=Check saved Kotlin").$("..").$('[role="status"]');
  await status.waitForDisplayed({ timeout: 30_000 });
  await browser.waitUntil(async () => (await status.getText()) !== "Checking saved Kotlin source…",
    { timeout: 65_000, timeoutMsg: "The saved Kotlin diagnostic did not finish" });
  assert.equal(await status.getText(), "1 Kotlin diagnostic in Problems.");
  await browser.$('.monaco-editor .squiggly-error').waitForExist({ timeout: 15_000 });
  const problems = browser.$('[role="tab"][title="Problems in the current project"]');
  if ((await problems.getAttribute("aria-selected")) !== "true") await problems.click();
  const panel = browser.$('section[aria-label="Problems"]');
  await panel.waitForDisplayed();
  const row = panel.$('[role="treeitem"][aria-label*="suffixx"]');
  if (!(await row.isDisplayed())) throw new Error(`Kotlin error is missing from Problems: ${await panel.getText()}`);
  assert.match(await row.getAttribute("aria-label") ?? "", /line 3, column 1, provider Kotlin compiler \(line only\)/);
});

Then<StoryWorld>("restoring the call clears the diagnostic and preserves the original source", { timeout: 35_000 }, async function () {
  const { app, lease } = session(this);
  const surface = new NativeEditorSurface(app);
  await surface.focus(file);
  await app.browser().keys(["Control", "z"]);
  await app.browser().$('.monaco-editor .squiggly-error').waitForExist({ reverse: true });
  await surface.save(file);
  await surface.assertDirty(file, false);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source);
  const browser = app.browser();
  const check = browser.$("button=Check saved Kotlin");
  await check.waitForEnabled();
  await check.click();
  const status = check.$("..").$('[role="status"]');
  await status.waitForDisplayed({ timeout: 30_000 });
  await browser.waitUntil(async () => (await status.getText()) !== "Checking saved Kotlin source…", { timeout: 30_000 });
  assert.equal(await status.getText(), "No diagnostics for this saved file.");
  assert.equal(await readFile(path.join(lease.paths.workspace, javaCaller), "utf8"), javaCallerSource);
  await app.closeNativeWindow();
});

When<StoryWorld>("the person presses F12 on a call to the second Kotlin file", async function () {
  const { app, projectPath } = session(this);
  await placeOnCall(app, 5, path.posix.join(projectPath, file));
  await app.browser().keys(["F12"]);
});

Then<StoryWorld>("the editor opens the exact saved declaration in the second file", { timeout: 45_000 }, async function () {
  const { app, lease, projectPath } = session(this);
  const destination = path.posix.join(projectPath, remote);
  const surface = new NativeEditorSurface(app);
  await app.browser().waitUntil(async () => {
    const status = app.browser().$('[role="status"][aria-label="Kotlin Go to Definition"]');
    if (await status.isExisting()) {
      const message = await status.getText();
      if (message && message !== "Resolving Kotlin definition…") throw new Error(message);
    }
    return (await surface.tab(destination).isExisting()) && (await surface.tab(destination).getAttribute("aria-selected")) === "true" &&
      (await app.browser().$('[data-testid="editor-cursor-position"]').getAttribute("aria-label")) === "Line 2, column 14";
  }, { timeout: 40_000, timeoutMsg: "F12 did not reveal the declaration in the second Kotlin source" });
  assert.equal(await readFile(path.join(lease.paths.workspace, destination), "utf8"), remoteSource);
  assert.equal(await surface.tab(remote).isExisting(), false);
  assert.equal(await readFile(path.join(lease.paths.workspace, remote), "utf8"), unrelatedSource);
});

When<StoryWorld>("the person leaves a draft in the destination and retries navigation", async function () {
  const { app, projectPath } = session(this);
  const destination = path.posix.join(projectPath, remote);
  const origin = path.posix.join(projectPath, file);
  const surface = new NativeEditorSurface(app);
  await surface.focus(destination);
  await app.browser().keys(["x"]);
  await surface.assertDirty(destination, true);
  await surface.tab(origin).click();
  await placeOnCall(app, 5, origin);
  await app.browser().keys(["F12"]);
});

Then<StoryWorld>("the editor keeps the caller open and preserves the destination draft", { timeout: 75_000 }, async function () {
  const { app, lease, projectPath } = session(this);
  const destination = path.posix.join(projectPath, remote);
  const origin = path.posix.join(projectPath, file);
  const surface = new NativeEditorSurface(app);
  await waitForUnresolvedKotlinDraft(app);
  assert.equal(await surface.tab(origin).getAttribute("aria-selected"), "true");
  await surface.assertDirty(destination, true);
  assert.equal(await readFile(path.join(lease.paths.workspace, destination), "utf8"), remoteSource);
  await surface.tab(destination).click();
  await surface.focus(destination);
  await app.browser().keys(["Control", "z"]);
  await surface.assertDirty(destination, false);
  await app.closeNativeWindow();
});

When<StoryWorld>("the person requests diagnostics for a saved Kotlin call into Java", async function () {
  const { app } = session(this);
  const check = app.browser().$("button=Check saved Kotlin");
  await check.waitForEnabled();
  await check.click();
});

Then<StoryWorld>("the editor explains the provider's classpath limitation and preserves the sources", { timeout: 35_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const status = browser.$("button=Check saved Kotlin").$("..").$('[role="status"]');
  await status.waitForDisplayed({ timeout: 30_000 });
  await browser.waitUntil(async () => (await status.getText()) !== "Checking saved Kotlin source…", { timeout: 30_000 });
  assert.match(await status.getText(), /cannot use compiled outputs from the selected workspace/);
  await browser.$('[role="tab"][aria-label^="Problems · incomplete"]').click();
  const problems = browser.$('section[aria-label="Problems"]');
  await problems.waitForDisplayed();
  assert.match(await problems.$('[role="alert"]').getText(), /cannot use compiled outputs from the selected workspace/);
  assert.match(await problems.$('[role="status"]').getText(), /cannot report diagnostics for this file/);
  assert.equal(await browser.$('.monaco-editor .squiggly-error').isExisting(), false);
  assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), mixedSource);
  assert.equal(await readFile(path.join(lease.paths.workspace, javaFile), "utf8"), javaSource);
  assert.equal((await readFile(path.join(lease.paths.workspace, "target/classes/fixture/JavaValue.class"))).readUInt32BE(0), 0xcafebabe);
  await app.closeNativeWindow();
});

After<StoryWorld>({ tags: "@native-kotlin-editor", timeout: 45_000 }, async function () {
  const current = sessions.get(this);
  if (!current) return;
  try { await current.app.dispose(); }
  finally { await current.lease.dispose(); sessions.delete(this); }
});
