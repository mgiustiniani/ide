import type { RefactorKitCapabilities } from "./refactorkit";
import type {
  JavaProjectContextAuthority, JavaProjectContextSchemaVersion, JavaProjectOperationContext,
} from "./java-project-context";

export interface JavaProjectDependencyCyclesRequest extends JavaProjectContextAuthority {
  requestId: string;
  projectContext: JavaProjectOperationContext;
  providerId: string;
}

export const dependencyCycleRefusalReasons = [
  "architecture.inspectionUnavailable",
  "architecture.snapshotStale",
  "architecture.buildModelNotFound",
  "architecture.buildModelPartial",
  "architecture.buildModelUnavailable",
  "architecture.graphLimitExceeded",
  "architecture.moduleIdentityMismatch",
] as const;
export type DependencyCycleRefusalReason = typeof dependencyCycleRefusalReasons[number];

export type JavaProjectDependencyCyclesResult = JavaProjectContextAuthority & {
  requestId: string;
  schemaVersion: 1;
  projectPath: string;
  contextSchemaVersion: JavaProjectContextSchemaVersion;
  contextHash: string;
  snapshotHash: string;
  providerId: string;
  dependencyScope: "main-compile";
} & (
  | { status: "ready"; cyclicModuleGroups: string[][] }
  | { status: "refused"; reason: DependencyCycleRefusalReason }
  | { status: "cancelled" }
);

export function supportsDependencyCycleContext(
  version: JavaProjectContextSchemaVersion | undefined,
  providerId: string,
): version is JavaProjectContextSchemaVersion {
  if (providerId !== "maven-effective-v1" && providerId !== "gradle-effective-v1") return false;
  return version !== undefined && version !== "java-project-context-v1" &&
    (version !== "java-project-context-v2" || providerId === "maven-effective-v1");
}

function uniqueMethod(capabilities: RefactorKitCapabilities | null | undefined, name: string) {
  const methods = capabilities?.methods?.filter(method => method.name === name);
  return methods?.length === 1 ? methods[0] : undefined;
}

function cycleInspection(capabilities?: RefactorKitCapabilities | null) {
  const method = uniqueMethod(capabilities, "project.dependencyCycles");
  return method?.requiresProject === true && method.writesWorkspace === false &&
    method.features?.typedSchemaV1 === true &&
    method.features.readOnly === true &&
    method.features.snapshotBound === true &&
    method.features.mainCompileDependencies === true ? method : undefined;
}

export function javaProjectDependencyCyclesOffered(capabilities?: RefactorKitCapabilities | null): boolean {
  return cycleInspection(capabilities) !== undefined;
}

export function javaProjectDependencyCyclesCancellable(capabilities?: RefactorKitCapabilities | null): boolean {
  const cancel = uniqueMethod(capabilities, "intelligence.cancel");
  return cycleInspection(capabilities)?.features?.cooperativeCancellation === true &&
    cancel?.requiresProject === false && cancel.writesWorkspace === false &&
    cancel.features?.requestIdCancellation === true && cancel.features.jsonRpcCancellationError === true;
}
