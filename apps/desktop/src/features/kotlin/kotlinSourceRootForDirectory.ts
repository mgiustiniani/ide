import type { JavaEffectiveProjectContext, JavaProjectModule, JavaProjectSourceRootEvidence, JavaProjectSourceSet } from "@ide/contracts";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core/editor-open-coordinator";
import { javaSourceRootWorkspacePath } from "../refactorkit-java-project-model/javaTypeProjectContext";

function mavenKotlinRoot(fact: JavaProjectSourceRootEvidence): boolean {
  return fact.providerId === "maven-effective-v1" && fact.origin === "build-plugin" &&
    fact.pluginId === "org.jetbrains.kotlin:kotlin-maven-plugin" &&
    (fact.availability === "complete" || fact.availability === "partial");
}

function declaredKotlinRoots(module: JavaProjectModule, sourceSet: JavaProjectSourceSet): string[] {
  if (module.providerId === "gradle-effective-v1") {
    const ownership = sourceSet.kotlinSourceOwnership;
    return ownership?.availability === "complete" &&
      ownership.origin === "gradle-evaluated-kotlin-source-directory-set" &&
      ownership.pluginId === "org.jetbrains.kotlin.jvm" ? ownership.sourceRoots : [];
  }
  if (module.providerId !== "maven-effective-v1") return [];
  return sourceSet.sourceRoots.filter(root => sourceSet.sourceRootEvidence?.some(fact => fact.path === root && mavenKotlinRoot(fact)));
}

export function kotlinSourceRootForDirectory(
  directory: string,
  projectPath: string,
  context: JavaEffectiveProjectContext | null,
): string | null {
  const owner = kotlinSourceOwnerForDirectory(directory, projectPath, context);
  return owner?.roots.length === 1 ? owner.roots[0]! : null;
}

export function kotlinSourceOwnerForDirectory(
  directory: string,
  projectPath: string,
  context: JavaEffectiveProjectContext | null,
): { roots: string[]; module: JavaProjectModule; sourceSet: JavaProjectSourceSet } | null {
  if (context?.status !== "available" ||
      (directory !== "" && !isNormalizedWorkspaceRelativePath(directory))) return null;
  const normalizeRoot = (root: string) => javaSourceRootWorkspacePath(root, projectPath, context.schemaVersion);
  const contains = (root: string | null) => root !== null &&
    (root === "" || directory === root || directory.startsWith(`${root}/`));
  const owners: { roots: string[]; module: JavaProjectModule; sourceSet: JavaProjectSourceSet }[] = [];
  for (const module of context.modules) {
    const providers = context.providers.filter(provider => provider.providerId === module.providerId);
    if (providers.length !== 1 || providers[0]?.status !== "available") continue;
    for (const sourceSet of module.sourceSets) {
      if (sourceSet.generatedSourceRoots.some(root => contains(normalizeRoot(root)))) return null;
      const roots = [...new Set(declaredKotlinRoots(module, sourceSet).map(normalizeRoot))]
        .filter((root): root is string => root !== null && contains(root));
      if (roots.length) owners.push({ roots, module, sourceSet });
    }
  }
  return owners.length === 1 ? owners[0]! : null;
}

export function kotlinSourceSetKindForFile(
  filePath: string,
  projectPath: string,
  context: JavaEffectiveProjectContext | null,
): "main" | "test" | null {
  if (!context || !filePath.endsWith(".kt") || !isNormalizedWorkspaceRelativePath(filePath)) return null;
  const owner = kotlinSourceOwnerForDirectory(filePath.substring(0, filePath.lastIndexOf("/")), projectPath, context);
  if (!owner) return null;
  const { module, roots, sourceSet } = owner;
  if (sourceSet.kind === "main") return "main";
  if (sourceSet.kind === "test" || sourceSet.kind === "integration-test") return "test";
  if (module.providerId !== "maven-effective-v1") return null;

  // Maven can report Kotlin compilations as custom source sets. Check the goal of every enclosing Kotlin root.
  const facts = (sourceSet.sourceRootEvidence ?? []).filter(fact => mavenKotlinRoot(fact) &&
    (fact.goal === "compile" || fact.goal === "test-compile"));
  const goals = roots.map(root => facts.filter(fact =>
    javaSourceRootWorkspacePath(fact.path, projectPath, context.schemaVersion) === root).map(fact => fact.goal));
  const goal = goals[0]?.[0];
  if (!goal || !goals.every(rootGoals => rootGoals.length > 0 && rootGoals.every(candidate => candidate === goal))) return null;
  return goal === "compile" ? "main" : "test";
}
