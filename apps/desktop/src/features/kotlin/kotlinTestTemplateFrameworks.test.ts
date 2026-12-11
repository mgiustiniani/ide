import type { JavaEffectiveProjectContext, JavaProjectSourceSet } from "@ide/contracts";
import { expect, it } from "vitest";
import { kotlinTestTemplateFrameworks } from "./kotlinTestTemplateFrameworks";

const root = "project/app/verification/kotlin";
const hash = "2".repeat(64);
const jupiter = "/repository/org/junit/jupiter/junit-jupiter-api/5.11.2/junit-jupiter-api-5.11.2.jar";
const testng = "/cache/modules-2/files-2.1/org.testng/testng/7.11.0/" + "a".repeat(40) + "/testng-7.11.0.jar";

function gradleContext() {
  const test = {
    id: "test", kind: "test", outputDirectories: ["project/app/build/classes/kotlin/test"],
    sourceRoots: [], generatedSourceRoots: [], analysisSourceRoots: [], runtimeClasspath: [],
    kotlinSourceOwnership: {
      availability: "complete", origin: "gradle-evaluated-kotlin-source-directory-set",
      pluginId: "org.jetbrains.kotlin.jvm", sourceRoots: [root],
      outputDirectory: "project/app/build/classes/kotlin/test", compileTaskPath: ":app:compileTestKotlin",
    },
    compileClasspath: [jupiter, testng, "/repository/junit-4.13.2.jar"].map(path => ({
      path, fingerprint: hash, providerId: "gradle-effective-v1", sourceSetId: "test", moduleId: ":app",
    })),
  } as unknown as JavaProjectSourceSet;
  const context = {
    status: "available", schemaVersion: "java-project-context-v7",
    providers: [{ providerId: "gradle-effective-v1", status: "available" }],
    modules: [{ id: ":app", root: "project/app", providerId: "gradle-effective-v1", sourceSets: [test] }],
  } as JavaEffectiveProjectContext;
  return { context, test };
}

it("uses the evaluated Gradle Kotlin test root and resolved classpath locations", () => {
  const { context, test } = gradleContext();
  const templates = (file: string) => kotlinTestTemplateFrameworks(file, "project", context);
  expect(templates(root + "/Example.kt")).toEqual(["junit5", "testng"]);
  expect(templates(root + "-old/Example.kt")).toEqual([]);
  expect(templates(root + "/Example.kts")).toEqual([]);
  test.kotlinSourceOwnership!.sourceRoots.push(root + "/nested");
  expect(templates(root + "/nested/Example.kt")).toEqual(["junit5", "testng"]);
  test.kotlinSourceOwnership!.sourceRoots = ["."];
  context.modules[0]!.root = ".";
  expect(kotlinTestTemplateFrameworks("Example.kt", ".", context)).toEqual(["junit5", "testng"]);
  expect(templates("../Example.kt")).toEqual([]);
  test.runtimeClasspath = test.compileClasspath;
  test.compileClasspath = [];
  expect(templates(root + "/Example.kt")).toEqual([]);
});

it("rejects production, generated, ambiguous, and unavailable owners", () => {
  const { context, test } = gradleContext();
  const templates = () => kotlinTestTemplateFrameworks(root + "/Example.kt", "project", context);
  test.kind = "main";
  expect(templates()).toEqual([]);
  test.kind = "test";
  test.generatedSourceRoots = [root];
  expect(templates()).toEqual([]);
  test.generatedSourceRoots = [];
  context.modules[0]!.sourceSets.push({ ...test, id: "otherTest" });
  expect(templates()).toEqual([]);
  context.modules[0]!.sourceSets.pop();
  context.providers[0]!.status = "unavailable";
  expect(templates()).toEqual([]);
});

it("requires matching Maven compiler goal, output, coordinates and digest for a custom test root", () => {
  const { context, test } = gradleContext();
  const providerId = "maven-effective-v1";
  const path = "/cache/junit/junit/4.13.2/junit-4.13.2.jar";
  const module = context.modules[0]!;
  context.providers[0]!.providerId = providerId;
  module.providerId = providerId;
  test.id = "maven-custom-test";
  test.kind = "custom";
  test.sourceRoots = [root];
  test.sourceRootEvidence = [{
    path: root, origin: "build-plugin", providerId, pluginId: "org.jetbrains.kotlin:kotlin-maven-plugin",
    goal: "test-compile", phase: "test-compile", availability: "partial",
    descriptorPath: null, profileId: null, executionId: null,
  }];
  const artifact = {
    path, coordinates: { groupId: "junit", artifactId: "junit", version: "4.13.2" },
    extension: "jar", classifier: null, scope: "test" as const, transitive: false, fingerprint: hash,
  };
  test.compileClasspath = [{ path, fingerprint: hash, artifact, providerId,
    moduleId: module.id, sourceSetId: test.id, dependencyScope: null }];
  module.sourceSets.push({ ...test, id: "test", kind: "test", sourceRoots: [], sourceRootEvidence: [] });
  const templates = () => kotlinTestTemplateFrameworks(root + "/Example.kt", "project", context);
  expect(templates()).toEqual(["junit4"]);
  artifact.fingerprint = "3".repeat(64);
  expect(templates()).toEqual([]);
  artifact.fingerprint = hash;
  test.sourceRootEvidence[0]!.goal = "compile";
  expect(templates()).toEqual([]);
  test.sourceRootEvidence[0]!.goal = "test-compile";
  const nested = root + "/nested";
  test.sourceRoots.push(nested);
  test.sourceRootEvidence.push({ ...test.sourceRootEvidence[0]!, path: nested });
  const nestedTemplates = () => kotlinTestTemplateFrameworks(nested + "/Example.kt", "project", context);
  expect(nestedTemplates()).toEqual(["junit4"]);
  test.sourceRootEvidence[1]!.goal = "compile";
  expect(nestedTemplates()).toEqual([]);
  test.outputDirectories = ["other-output"];
  expect(templates()).toEqual([]);
});
