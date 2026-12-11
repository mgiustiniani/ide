import type { JavaEffectiveProjectContext, JavaProjectClasspathEntry } from "@ide/contracts";
import type { KotlinTestTemplateFramework } from "@ide/ui";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core/editor-open-coordinator";
import { javaSourceRootWorkspacePath } from "../refactorkit-java-project-model/javaTypeProjectContext";
import { kotlinSourceOwnerForDirectory } from "./kotlinSourceRootForDirectory";

const frameworks = [
  { framework: "junit4", groupId: "junit", artifactId: "junit" },
  { framework: "junit5", groupId: "org.junit.jupiter", artifactId: "junit-jupiter-api" },
  { framework: "testng", groupId: "org.testng", artifactId: "testng" },
] as const;

function isFrameworkArtifact(entry: JavaProjectClasspathEntry, groupId: string, artifactId: string): boolean {
  if (!entry.fingerprint || !/^[0-9a-f]{64}$/u.test(entry.fingerprint)) return false;
  if (entry.artifact) {
    const artifact = entry.artifact;
    return artifact.path === entry.path && artifact.fingerprint === entry.fingerprint &&
      artifact.extension === "jar" && artifact.classifier === null &&
      artifact.coordinates.groupId === groupId && artifact.coordinates.artifactId === artifactId;
  }
  if (entry.providerId !== "gradle-effective-v1") return false;

  // Some evaluated Gradle contexts attest the resolved path and digest without publishing coordinates.
  const resolvedPath = entry.path.replaceAll("\\", "/");
  if (!/^(?:\/|[A-Za-z]:\/)/u.test(resolvedPath)) return false;
  const parts = resolvedPath.split("/");
  const jar = parts.at(-1);
  const version = parts.at(-2);
  const repositoryGroup = groupId.split(".");
  if (version && jar === `${artifactId}-${version}.jar` &&
      parts.slice(-(repositoryGroup.length + 3), -2).join("/") === `${repositoryGroup.join("/")}/${artifactId}`) return true;

  const cacheVersion = parts.at(-3);
  const cacheDigest = parts.at(-2);
  return !!cacheVersion && !!cacheDigest && /^[0-9a-f]{40}$/u.test(cacheDigest) &&
    jar === `${artifactId}-${cacheVersion}.jar` &&
    parts.slice(-7, -3).join("/") === `modules-2/files-2.1/${groupId}/${artifactId}`;
}

export function kotlinTestTemplateFrameworks(
  filePath: string,
  projectPath: string,
  context: JavaEffectiveProjectContext | null,
): KotlinTestTemplateFramework[] {
  if (!context || !filePath.endsWith(".kt") || !isNormalizedWorkspaceRelativePath(filePath)) return [];
  const directory = filePath.substring(0, filePath.lastIndexOf("/"));
  const owner = kotlinSourceOwnerForDirectory(directory, projectPath, context);
  if (!owner) return [];
  const { roots, module, sourceSet } = owner;
  const test = sourceSet.kind === "test" || sourceSet.kind === "integration-test";
  const mavenKotlinTest = module.providerId === "maven-effective-v1" &&
    roots.every(root => sourceSet.sourceRootEvidence?.some(fact =>
      fact.providerId === module.providerId && fact.origin === "build-plugin" &&
      fact.pluginId === "org.jetbrains.kotlin:kotlin-maven-plugin" && fact.goal === "test-compile" &&
      (fact.availability === "complete" || fact.availability === "partial") &&
      javaSourceRootWorkspacePath(fact.path, projectPath, context.schemaVersion) === root));
  const customMavenTest = sourceSet.kind === "custom" && mavenKotlinTest &&
    sourceSet.outputDirectories.length > 0 && module.sourceSets.some(candidate =>
      (candidate.kind === "test" || candidate.kind === "integration-test") &&
      sourceSet.outputDirectories.every(output => candidate.outputDirectories.includes(output)));
  if ((!test && !customMavenTest) || (module.providerId === "maven-effective-v1" && !mavenKotlinTest)) return [];

  const classpath = sourceSet.compileClasspath.filter(entry =>
    entry.providerId === module.providerId && entry.moduleId === module.id && entry.sourceSetId === sourceSet.id);
  return frameworks.flatMap(({ framework, groupId, artifactId }) =>
    classpath.some(entry => isFrameworkArtifact(entry, groupId, artifactId)) ? [framework] : []);
}
