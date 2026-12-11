import type {
  GradleKotlinBuildScript, GradleKotlinSettingsReference, JavaEffectiveProjectContext,
  JavaProjectModule, LanguagePosition, LanguageRange,
} from "@ide/contracts";

type GradleScriptFile = Pick<GradleKotlinBuildScript, "path" | "contentSha256">;
type GradleProjectReference = {
  source: GradleScriptFile;
  target: GradleScriptFile;
  targetModule?: JavaProjectModule;
};

function contains(range: LanguageRange, position: LanguagePosition): boolean {
  return range.start.line === position.line && range.end.line === position.line &&
    range.start.character <= position.character && position.character < range.end.character;
}

export function gradleKotlinProjectDefinition(
  context: JavaEffectiveProjectContext | null,
  path: string,
  position: LanguagePosition,
): GradleProjectReference | undefined {
  if (context?.status !== "available") return;
  const owner = context.modules.find(module => module.gradleKotlinBuildScript?.path === path);
  const source = owner?.gradleKotlinBuildScript;
  if (!owner || !source) {
    const matches: GradleProjectReference[] = context.modules.flatMap(module => {
      const source = module.gradleKotlinSettingsReference;
      const target = module.gradleKotlinBuildScript;
      return source?.path === path && target && contains(source.range, position)
        ? [{ source, target, targetModule: module }] : [];
    });
    for (const reference of context.gradleKotlinIncludedBuildReferences ?? []) {
      if (reference.source.path === path && contains(reference.source.range, position)) matches.push(reference);
    }
    return matches.length === 1 ? matches[0] : undefined;
  }
  const dependencies = source.projectDependencies?.filter(({ range }) => contains(range, position));
  if (dependencies?.length !== 1) return;
  const target = context.modules.find(module => module.providerId === owner.providerId &&
    module.buildRoot === owner.buildRoot && module.id === dependencies[0].targetModuleId);
  if (!target?.gradleKotlinBuildScript) return;
  return { source, target: target.gradleKotlinBuildScript, targetModule: target };
}

export function gradleKotlinProjectUsages(
  context: JavaEffectiveProjectContext | null,
  path: string,
  position: LanguagePosition,
) {
  if (context?.status !== "available") return;
  const selection = gradleKotlinProjectDefinition(context, path, position);
  if (!selection) return;
  const { targetModule, target } = selection;
  const usages: GradleKotlinSettingsReference[] = targetModule
    ? context.modules.flatMap(module => {
      const script = module.gradleKotlinBuildScript;
      if (!script || module.providerId !== targetModule.providerId || module.buildRoot !== targetModule.buildRoot) return [];
      return (script.projectDependencies ?? [])
        .filter(reference => reference.targetModuleId === targetModule.id)
        .map(({ range }) => ({ path: script.path, contentSha256: script.contentSha256, range }));
    })
    : (context.gradleKotlinIncludedBuildReferences ?? [])
      .filter(reference => reference.target.path === target.path && reference.target.contentSha256 === target.contentSha256)
      .map(reference => reference.source);
  usages.sort((left, right) => left.path.localeCompare(right.path) ||
    left.range.start.line - right.range.start.line || left.range.start.character - right.range.start.character);
  return { ...selection, declaration: targetModule?.gradleKotlinSettingsReference, usages };
}
