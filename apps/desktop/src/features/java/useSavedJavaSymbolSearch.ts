import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  captureJavaProjectOperationContext, javaSavedSymbolSearchOffered,
  type JavaEffectiveProjectContext, type JavaProjectContextSettings, type JavaSavedSymbol,
  type JavaSavedSymbolProvider, type JavaSavedSymbolScope, type LanguageRange, type RefactorKitCapabilities,
} from "@ide/contracts";
import type { JavaSavedSymbolsPort } from "@ide/web-core/ports";
import { sourceContentSha256 } from "../editor/savedSource";

interface Workspace {
  workspaceId: string | null;
  generation: number;
  isSwitching: boolean;
  isMetadataLoading: boolean;
}

interface Dependencies {
  capabilities?: RefactorKitCapabilities | null;
  context: JavaEffectiveProjectContext | null;
  settings: JavaProjectContextSettings;
  workspaceId: string | null;
  generation: number;
  ready: boolean;
  buildRevision: number;
  getWorkspace(): Workspace;
  inputsCurrent(): boolean;
  readSaved(path: string): Promise<{ filePath: string; content: string }>;
  bufferMatches(path: string, savedText: string): boolean;
  navigate(path: string, range: LanguageRange, current: () => boolean, signal: AbortSignal, savedText: string): Promise<boolean>;
  port: JavaSavedSymbolsPort;
}

export interface JavaSavedSymbolScopeOption {
  key: string;
  label: string;
  scope: JavaSavedSymbolScope;
  kind: "main" | "test";
}

function savedSymbolScopes(
  context: JavaEffectiveProjectContext, settings: JavaProjectContextSettings,
  capabilities?: RefactorKitCapabilities | null,
): JavaSavedSymbolScopeOption[] {
  const eligible = new Set<JavaSavedSymbolProvider>();
  if (javaSavedSymbolSearchOffered(capabilities, "maven-effective-v1")) eligible.add("maven-effective-v1");
  if (settings.gradle && context.schemaVersion === "java-project-context-v3" &&
      context.providers.some(provider => provider.providerId === "gradle-effective-v1" && provider.status === "available") &&
      javaSavedSymbolSearchOffered(capabilities, "gradle-effective-v1")) eligible.add("gradle-effective-v1");

  return context.modules.flatMap(module => {
    const { providerId } = module;
    if ((providerId !== "maven-effective-v1" && providerId !== "gradle-effective-v1") || !eligible.has(providerId)) return [];
    const label = providerId === "gradle-effective-v1"
      ? `${module.projectPath ?? module.name} (${module.root})` : module.name;
    return module.sourceSets.flatMap(set => {
      if ((set.kind !== "main" && set.kind !== "test") || set.compilerOptionsAvailability !== "complete") return [];
      return [{ key: JSON.stringify([providerId, module.id, set.id]), label: `${label} · ${set.kind === "main" ? "Main" : "Test"}`,
        kind: set.kind, scope: { providerId, moduleId: module.id, sourceSetId: set.id } }];
    });
  });
}

export function useSavedJavaSymbolSearch(dependencies: Dependencies) {
  const { capabilities, context, settings, workspaceId, generation, ready, buildRevision, port } = dependencies;
  const selected = useMemo(() => {
    if (!workspaceId || context?.status !== "available") return;
    const scopes = savedSymbolScopes(context, settings, capabilities);
    if (!scopes.length) return;
    try {
      const project = captureJavaProjectOperationContext({ context, settings });
      if (project) return { scopes, project, authority: { workspaceId, generation } };
    } catch { return undefined; }
  }, [capabilities, context, settings, workspaceId, generation]);
  const current = useRef({ selected, dependencies });
  current.current = { selected, dependencies };
  const [dialog, setDialog] = useState<{ selected: typeof selected; initialQuery: string; revision: number }>();
  const sequence = useRef(0);

  const available = !!selected && ready && dependencies.inputsCurrent();
  const opened = selected && available && dialog?.selected === selected && dialog.revision === buildRevision ? dialog : undefined;
  useLayoutEffect(() => {
    if (dialog && !opened) setDialog(undefined);
  }, [dialog, opened]);
  const close = () => setDialog(undefined);
  const open = (initialQuery = "") => {
    if (available) setDialog({ selected, initialQuery, revision: buildRevision });
  };

  function isCurrent(signal: AbortSignal) {
    const live = current.current;
    const workspace = live.dependencies.getWorkspace();
    return !signal.aborted && !!selected && live.selected === selected && live.dependencies.ready &&
      live.dependencies.buildRevision === buildRevision && live.dependencies.inputsCurrent() &&
      workspace.workspaceId === workspaceId && workspace.generation === generation &&
      !workspace.isSwitching && !workspace.isMetadataLoading;
  }

  async function search(query: string, option: JavaSavedSymbolScopeOption, signal: AbortSignal) {
    if (!selected || !isCurrent(signal)) throw new Error("Synchronize the Java project before searching again.");
    const requestId = `java-saved-symbols-${++sequence.current}`;
    const cancel = () => { void port.cancel(selected.authority, requestId).catch(() => undefined); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const response = await port.query({ ...selected.authority, requestId, projectContext: selected.project,
        scope: option.scope, query, limit: 50 });
      if (!isCurrent(signal)) throw new Error("The Java project changed. Search again.");
      if (response.status !== "ready") throw new Error(response.message);
      if (response.result.sourceSetKind !== option.kind) throw new Error("The Java source set changed. Search again.");
      return response.result;
    } finally { signal.removeEventListener("abort", cancel); }
  }

  async function openSymbol(symbol: JavaSavedSymbol, signal: AbortSignal) {
    const { path, range, contentSha256 } = symbol.location;
    if (!isCurrent(signal)) throw new Error("The Java project changed. Search again.");
    const saved = await dependencies.readSaved(path);
    const matches = saved.filePath === path && await sourceContentSha256(saved.content) === contentSha256;
    const canReveal = () => isCurrent(signal) && dependencies.bufferMatches(path, saved.content);
    if (!matches || !canReveal() || !(await dependencies.navigate(path, range, canReveal, signal, saved.content)))
      throw new Error("The Java source changed on disk or in the editor. Save or reload it before searching again.");
  }

  return { available, open, close, search, openSymbol,
    dialog: opened && selected ? { scopes: selected.scopes, initialQuery: opened.initialQuery } : undefined };
}
