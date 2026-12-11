import type { JavaEffectiveProjectContext, JavaProjectModule, JavaProjectSourceSet } from "@ide/contracts";
import { expect, it } from "vitest";
import { kotlinSourceRootForDirectory, kotlinSourceSetKindForFile } from "./kotlinSourceRootForDirectory";

function context(providerId: JavaProjectModule["providerId"], sourceSet: JavaProjectSourceSet) {
  return {
    status: "available",
    schemaVersion: "java-project-context-v7",
    providers: [{ providerId, status: "available" }],
    modules: [{ id: "app", name: "app", root: "project/app", providerId, sourceSets: [sourceSet] }],
  } as JavaEffectiveProjectContext;
}

const ordinarySourceSet: JavaProjectSourceSet = {
  id: "test", kind: "test", sourceLevel: 21, release: 21,
  sourceRoots: [], generatedSourceRoots: [], outputDirectories: [], analysisSourceRoots: [],
  compileClasspath: [], runtimeClasspath: [], moduleDependencies: [],
};

it("uses the evaluated Gradle Kotlin roots and rejects overlapping owners or generated paths", () => {
  const root = "project/app/verification/kotlin";
  const sourceSet: JavaProjectSourceSet = {
    ...ordinarySourceSet, sourceRoots: ["project/app/src/test/java"],
    kotlinSourceOwnership: {
      availability: "complete", origin: "gradle-evaluated-kotlin-source-directory-set",
      pluginId: "org.jetbrains.kotlin.jvm", sourceRoots: [root],
      outputDirectory: "project/app/build/classes/kotlin/test", compileTaskPath: ":app:compileTestKotlin",
    },
  };
  const model = context("gradle-effective-v1", sourceSet);
  const suggest = (directory: string) => kotlinSourceRootForDirectory(directory, "project", model);
  expect(suggest(root + "/example/sample")).toBe(root);
  expect(suggest(root + "-old/example")).toBeNull();
  expect(suggest("project/app/src/test/java/example")).toBeNull();
  sourceSet.kotlinSourceOwnership!.sourceRoots.push(root + "/nested");
  expect(suggest(root + "/nested/example")).toBeNull();
  expect(kotlinSourceSetKindForFile(root + "/nested/Probe.kt", "project", model)).toBe("test");
  expect(suggest(root + "/example")).toBe(root);
  model.modules[0]!.sourceSets.push({ ...sourceSet, id: "integrationTest" });
  expect(suggest(root + "/example")).toBeNull();
  expect(kotlinSourceSetKindForFile(root + "/nested/Probe.kt", "project", model)).toBeNull();
  model.modules[0]!.sourceSets.pop();
  sourceSet.generatedSourceRoots = [root + "/generated"];
  expect(suggest(root + "/generated/example")).toBeNull();
});

it("uses Maven Kotlin plugin evidence and resolves project-relative paths in older contexts", () => {
  const root = "app/custom/test";
  const sourceSet: JavaProjectSourceSet = {
    ...ordinarySourceSet, id: "maven-custom-test", kind: "custom", sourceRoots: [root],
    sourceRootEvidence: [{
      path: root, origin: "build-plugin", providerId: "maven-effective-v1",
      pluginId: "org.jetbrains.kotlin:kotlin-maven-plugin", availability: "partial",
      descriptorPath: null, profileId: null, executionId: null, goal: null, phase: null,
    }],
  };
  const model = context("maven-effective-v1", sourceSet);
  model.schemaVersion = "java-project-context-v2";
  expect(kotlinSourceRootForDirectory("project/" + root + "/sample", "project", model)).toBe("project/" + root);
  expect(kotlinSourceRootForDirectory("other/" + root + "/sample", "project", model)).toBeNull();
  const file = "project/" + root + "/sample/Probe.kt";
  expect(kotlinSourceSetKindForFile(file, "project", model)).toBeNull();
  const evidence = sourceSet.sourceRootEvidence![0]!;
  evidence.goal = "compile";
  expect(kotlinSourceSetKindForFile(file, "project", model)).toBe("main");
  evidence.goal = "test-compile";
  expect(kotlinSourceSetKindForFile(file, "project", model)).toBe("test");
  sourceSet.sourceRootEvidence!.push({ ...evidence, goal: "compile" });
  expect(kotlinSourceSetKindForFile(file, "project", model)).toBeNull();
  sourceSet.sourceRootEvidence = [];
  expect(kotlinSourceRootForDirectory("project/" + root + "/sample", "project", model)).toBeNull();
});
