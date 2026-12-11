import { expect, it } from "vitest";
import { hasJvmBuildDrafts, jvmBuildInputsChanged, jvmProjectBuildInputMatcher } from "./jvmProjectBuildInputs";

it.each([
  "pom.xml", "app/build.gradle.kts", "settings.gradle", "gradle.properties",
  "gradle/libs.versions.toml", ".mvn/maven.config", ".mvn/extensions.xml",
])("recognizes an edited project build file %s without confusing other projects", file => {
  const tab = { filePath: `project/${file}`, isDirty: true };
  expect(hasJvmBuildDrafts([tab], jvmProjectBuildInputMatcher("project"))).toBe(true);
  expect(hasJvmBuildDrafts([tab], jvmProjectBuildInputMatcher("project/peer"))).toBe(false);
  expect(hasJvmBuildDrafts([{ ...tab, isDirty: false, isNew: true }], jvmProjectBuildInputMatcher("project"))).toBe(true);
});

it("invalidates build authority across edit and discard but ignores clean tab selection and standalone scripts", () => {
  const filePath = "project/build.gradle.kts";
  const base = { tabs: [{ filePath, isDirty: false }], contents: { [filePath]: 'version = "1"' } };
  const edited = { tabs: [{ filePath, isDirty: true }], contents: { [filePath]: 'version = "2"' } };
  const isBuildInput = jvmProjectBuildInputMatcher("project");
  expect(jvmBuildInputsChanged(base, edited, isBuildInput)).toBe(true);
  expect(jvmBuildInputsChanged(edited, base, isBuildInput)).toBe(true);
  expect(jvmBuildInputsChanged(base, { tabs: [], contents: {} }, isBuildInput)).toBe(false);
  expect(jvmBuildInputsChanged({ tabs: base.tabs, contents: {} }, base, isBuildInput)).toBe(false);
  expect(jvmBuildInputsChanged(base, { ...base, contents: { [filePath]: 'version = "3"' } }, isBuildInput)).toBe(true);
  expect(jvmBuildInputsChanged(base, {
    tabs: [...base.tabs, { filePath: "project/Example.kts", isDirty: true }],
    contents: { ...base.contents, "project/Example.kts": "println(42)" },
  }, isBuildInput)).toBe(false);
});

it.each([
  { schemaVersion: "java-project-context-v2", path: "company/compiler.properties", editorPath: "project/company/compiler.properties" },
  { schemaVersion: "java-project-context-v7", path: "shared/compiler.properties", editorPath: "shared/compiler.properties" },
])("uses build evidence from $schemaVersion", ({ schemaVersion, path, editorPath }) => {
  const isBuildInput = jvmProjectBuildInputMatcher("project", { schemaVersion, buildEvidence: [{ path }] });
  expect(hasJvmBuildDrafts([{ filePath: editorPath, isDirty: true }], isBuildInput)).toBe(true);
  expect(hasJvmBuildDrafts([{ filePath: editorPath, isDirty: false }], isBuildInput)).toBe(false);
});
