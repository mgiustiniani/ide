import {
  dependencyCycleRefusalReasons,
  isJavaProjectOperationContext,
  supportsDependencyCycleContext,
  type DependencyCycleRefusalReason,
  type JavaProjectDependencyCyclesRequest,
  type JavaProjectDependencyCyclesResult,
} from "@ide/contracts";
import { Channel } from "@tauri-apps/api/core";
import { invokeTauri } from "./errors";

const invalid = "Invalid or uncorrelated dependency-cycle evidence.";
const maxModules = 1024;
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 128 && !/\p{Cc}/u.test(value);

function cycleGroups(value: unknown): string[][] {
  if (!Array.isArray(value) || value.length > maxModules) throw new Error(invalid);
  const modules = new Set<string>();
  return value.map((group: unknown) => {
    if (!Array.isArray(group) || !group.length || group.length > maxModules) throw new Error(invalid);
    return group.map((id: unknown) => {
      if (!identifier(id) || modules.has(id) || modules.size === maxModules) throw new Error(invalid);
      modules.add(id);
      return id;
    });
  });
}

async function readCycles(request: JavaProjectDependencyCyclesRequest, signal?: AbortSignal): Promise<unknown> {
  const command = "inspect_refactorkit_project_dependency_cycles";
  if (!signal) return invokeTauri(command, { request });
  let registered = false;
  let finished = false;
  let cancellation: Promise<unknown> | undefined;
  const cancel = () => {
    if (!registered || finished || !signal.aborted || cancellation) return;
    const { workspaceId, generation, requestId } = request;
    cancellation = invokeTauri("cancel_refactorkit_project_dependency_cycles", { workspaceId, generation, requestId })
      .catch(() => undefined);
  };
  const onRegistered = new Channel<null>(() => {
    registered = true;
    cancel();
  });
  signal.addEventListener("abort", cancel);
  try {
    return await invokeTauri(command, { request, onRegistered });
  } finally {
    finished = true;
    signal.removeEventListener("abort", cancel);
    await cancellation;
  }
}

export async function inspectProjectDependencyCycles(
  request: JavaProjectDependencyCyclesRequest,
  signal?: AbortSignal,
): Promise<JavaProjectDependencyCyclesResult | null> {
  if (signal?.aborted) return null;
  const { projectContext } = request;
  const version = projectContext?.contextSchemaVersion;
  if (!identifier(request.requestId) || !request.workspaceId ||
      !Number.isSafeInteger(request.generation) || request.generation < 1 ||
      !identifier(request.providerId) || !isJavaProjectOperationContext(projectContext) ||
      !supportsDependencyCycleContext(version, request.providerId))
    throw new Error(invalid);
  const authority = {
    workspaceId: request.workspaceId, generation: request.generation, requestId: request.requestId,
    projectPath: projectContext.projectPath, contextHash: projectContext.contextHash,
    contextSchemaVersion: version, snapshotHash: projectContext.snapshotHash, providerId: request.providerId,
    schemaVersion: 1 as const, dependencyScope: "main-compile" as const,
  };
  const raw = await readCycles(request, signal);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(invalid);
  const value = raw as Record<string, unknown>;
  if (Object.entries(authority).some(([field, expected]) => value[field] !== expected)) throw new Error(invalid);
  const fields = Object.keys(authority).length;
  if (value.status === "cancelled" && signal?.aborted && Object.keys(value).length === fields + 1)
    return { ...authority, status: "cancelled" };
  if (Object.keys(value).length !== fields + 2) throw new Error(invalid);
  if (value.status === "ready" && !("reason" in value))
    return { ...authority, status: "ready", cyclicModuleGroups: cycleGroups(value.cyclicModuleGroups) };
  const reason = value.reason as DependencyCycleRefusalReason;
  if (value.status === "refused" && !("cyclicModuleGroups" in value) && dependencyCycleRefusalReasons.includes(reason))
    return { ...authority, status: "refused", reason };
  throw new Error(invalid);
}
