import type { JavaProjectModule, JavaProjectSourceSet } from "@ide/contracts";

export interface JavaProjectSourceSetChoice {
  key: string;
  module: JavaProjectModule;
  set: JavaProjectSourceSet;
}

export function javaProjectSourceSetKey(module: JavaProjectModule, set: JavaProjectSourceSet): string {
  return JSON.stringify([module.providerId, module.id, set.id]);
}

interface ModuleRelationship {
  moduleId: string;
  module?: JavaProjectModule;
  scope: string;
  sourceSetId?: string;
  selection?: JavaProjectSourceSetChoice;
}

function uniqueMainSelection(module: JavaProjectModule): JavaProjectSourceSetChoice | undefined {
  const main = module.sourceSets.filter(set => set.kind === "main");
  if (main.length !== 1) return;
  const [set] = main;
  return { key: javaProjectSourceSetKey(module, set), module, set };
}

/** Project the provider's recorded edges without assigning them a target source set. */
export function javaProjectModuleRelationships(
  modules: readonly JavaProjectModule[],
  selected: JavaProjectSourceSetChoice,
): { dependencies: ModuleRelationship[]; dependents: ModuleRelationship[] } {
  const providerModules = modules.filter(module => module.providerId === selected.module.providerId);
  const byId = new Map<string, JavaProjectModule | null>();
  for (const module of providerModules) {
    byId.set(module.id, byId.has(module.id) ? null : module);
  }
  const dependencies = selected.set.moduleDependencies.map(edge => {
    const module = byId.get(edge.moduleId) ?? undefined;
    return { ...edge, module, selection: module && uniqueMainSelection(module) };
  });
  const dependents: ModuleRelationship[] = [];
  if (byId.get(selected.module.id) !== selected.module) return { dependencies, dependents };
  for (const module of providerModules) {
    for (const set of module.sourceSets) {
      for (const edge of set.moduleDependencies) {
        if (edge.moduleId !== selected.module.id) continue;
        const selection = byId.get(module.id) === module
          ? { key: javaProjectSourceSetKey(module, set), module, set }
          : undefined;
        dependents.push({ moduleId: module.id, module, scope: edge.scope, sourceSetId: set.id, selection });
      }
    }
  }
  return { dependencies, dependents };
}
