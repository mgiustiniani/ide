import {
  javaContextRefactoringOffered,
  type RefactorKitCapabilities,
  type RefactorKitChangeIntent,
  type RefactoringTarget,
} from "@ide/contracts";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core/editor-open-coordinator";
import type { JavaProjectModelLocation, JavaProjectModelTypeOperation } from "./JavaProjectModelPanel";
import type { JavaProjectContextController } from "./useJavaProjectContextController";
import type {
  JavaProjectModel, JavaProjectModelClass, JavaProjectModelPackage, JavaProjectModelSymbol,
} from "./useJavaProjectModelController";
import { javaSourceRootTargetPath } from "./javaSourceRootTargetPath";

export type JavaProjectRefactoringRequest =
  | { operation: JavaProjectModelTypeOperation; type: JavaProjectModelClass }
  | { operation: "encapsulate-field"; field: JavaProjectModelSymbol }
  | { operation: "move-package"; pkg: JavaProjectModelPackage }
  | { operation: "move-source-root"; sourceRoot: string };

export interface JavaProjectReviewTarget {
  operation: JavaProjectRefactoringRequest["operation"];
  target: RefactoringTarget;
  location?: JavaProjectModelLocation;
  changeIntent?: RefactorKitChangeIntent;
  description: string;
}

export function normalizeJavaProjectPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
}

function sourceInProject(path: string, projectPath: string): string | undefined {
  const normalized = normalizeJavaProjectPath(path);
  if (isNormalizedWorkspaceRelativePath(normalized) &&
      (!projectPath || normalized.startsWith(`${projectPath}/`))) return normalized;
}

function safeSourceRoot(path: string): boolean {
  return path.trim() === path && !path.includes(":") && isNormalizedWorkspaceRelativePath(path);
}

export function resolveJavaProjectReviewTarget(
  request: JavaProjectRefactoringRequest,
  project: Pick<JavaProjectContextController, "settings" | "context">,
  capabilities: RefactorKitCapabilities | null,
  model: JavaProjectModel | null,
): JavaProjectReviewTarget | undefined {
  const { context, settings } = project;
  const { operation } = request;
  if (!settings.sdkHome.trim() || context?.status !== "available" ||
      context.semanticAnalysis?.availability === "unqualified" ||
      !javaContextRefactoringOffered(capabilities, operation, "preview")) return;
  const projectPath = normalizeJavaProjectPath(settings.projectPath);
  if (settings.projectPath && !isNormalizedWorkspaceRelativePath(projectPath)) return;
  switch (operation) {
    case "move-class":
    case "safe-delete": {
      const { type } = request;
      const path = sourceInProject(type.path, projectPath);
      if (!path || !type.qualifiedName.trim() || !model?.classes.includes(type)) return;
      return {
        operation, target: { kind: "class", path, identity: type.qualifiedName },
        location: { path, line: type.line }, description: "a move or deletion",
      };
    }
    case "encapsulate-field": {
      const { field } = request;
      const path = sourceInProject(field.path, projectPath);
      if (!path || field.kind.toUpperCase() !== "FIELD" || !field.qualifiedName.trim() ||
          !model?.symbols.includes(field)) return;
      return {
        operation, target: { kind: "member", path, identity: field.qualifiedName },
        location: { path, line: field.line }, description: "field encapsulation",
      };
    }
    case "move-package": {
      const { pkg } = request;
      if (!model?.packages.includes(pkg)) return;
      const path = pkg.sourcePaths.map((source) => sourceInProject(source, projectPath)).find(Boolean);
      if (!path) return;
      return {
        operation, target: { kind: "package", path, identity: pkg.name },
        changeIntent: { operation, fromPackage: pkg.name, toPackage: "" },
        description: "a package move",
      };
    }
    case "move-source-root": {
      const { sourceRoot } = request;
      if ((projectPath && !safeSourceRoot(projectPath)) || !safeSourceRoot(sourceRoot) ||
          !context.modules.some((module) => module.sourceSets.some((set) => set.sourceRoots.includes(sourceRoot))))
        return;
      const path = javaSourceRootTargetPath(projectPath, sourceRoot, context.schemaVersion);
      return {
        operation, target: { kind: "source-root", path, identity: path },
        changeIntent: { operation, to: "" }, description: "a source-root move",
      };
    }
  }
}
