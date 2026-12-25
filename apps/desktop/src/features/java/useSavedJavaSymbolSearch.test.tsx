import { createHash, webcrypto } from "node:crypto";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { JavaSavedSymbol, RefactorKitCapabilities } from "@ide/contracts";
import { javaProjectContextResponse } from "../../../../../tests/story/fixtures/java-project-context-response";
import { useSavedJavaSymbolSearch } from "./useSavedJavaSymbolSearch";

type Dependencies = Parameters<typeof useSavedJavaSymbolSearch>[0];

const source = "class Engine {}\n";
const path = "app/src/main/java/Engine.java";
const symbol: JavaSavedSymbol = {
  id: "Engine",
  name: "Engine",
  kind: "class",
  location: {
    path,
    range: { start: { line: 0, character: 6 }, end: { line: 0, character: 12 } },
    contentSha256: createHash("sha256").update(source).digest("hex"),
  },
};
const capabilities: RefactorKitCapabilities = {
  api: "refactorkit", apiVersion: "0.2", provider: "refactorkit", providerVersion: "0.8.0",
  javaImportExternalClass: {
    supported: false, targetDirectory: false, preview: false, apply: false, rollback: false,
    stability: "experimental",
  },
  methods: [{
    name: "intelligence.query", stability: "experimental", requiresProject: true, writesWorkspace: false,
    features: { javaSavedWorkspaceSymbolsV1: true, javaSavedWorkspaceSymbolsContentSha256: true },
  }],
};

function setup(content: string, bufferMatches: boolean) {
  vi.stubGlobal("crypto", webcrypto);
  const settings = { projectPath: "", sdkHome: "/jdk", mavenRepository: "",
    activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const authority = { workspaceId: "java-workspace", generation: 1 };
  const { context } = javaProjectContextResponse({ ...settings, ...authority, requestId: "project" });
  context.modules[0]!.sourceSets[0]!.compilerOptionsAvailability = "complete";
  const navigate = vi.fn<Dependencies["navigate"]>().mockResolvedValue(true);
  const { result } = renderHook(() => useSavedJavaSymbolSearch({
    ...authority, capabilities, context, settings, buildRevision: 0, ready: true,
    getWorkspace: () => ({ ...authority, isSwitching: false, isMetadataLoading: false }),
    inputsCurrent: () => true,
    readSaved: async filePath => ({ filePath, content }),
    bufferMatches: () => bufferMatches,
    navigate,
    port: { query: vi.fn(), cancel: vi.fn() },
  }));
  expect(result.current.available).toBe(true);
  return { open: () => result.current.openSymbol(symbol, new AbortController().signal), navigate };
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  { reason: "a disk edit arrives before project invalidation", content: "// changed\n" + source, bufferMatches: true },
  { reason: "the target buffer is dirty", content: source, bufferMatches: false },
])("refuses a result before opening when $reason", async ({ content, bufferMatches }) => {
  const { open, navigate } = setup(content, bufferMatches);
  await expect(open()).rejects.toThrow("The Java source changed on disk or in the editor.");
  expect(navigate).not.toHaveBeenCalled();
});

it("reveals the exact range while the source and buffer agree", async () => {
  const { open, navigate } = setup(source, true);
  await open();
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    path, symbol.location.range, expect.any(Function), expect.any(AbortSignal), source,
  );
});

it("offers both evaluated Gradle projects by canonical identity only with the Gradle marker", () => {
  const authority = { workspaceId: "java-workspace", generation: 1 };
  const settings = { projectPath: "nested", sdkHome: "/jdk", mavenRepository: "",
    activeMavenProfiles: [], inactiveMavenProfiles: [],
    gradle: { executable: "/gradle/bin/gradle", userHome: "/gradle-home", projectProperties: {} } };
  const { context } = javaProjectContextResponse({ ...settings, ...authority, requestId: "project" });
  context.schemaVersion = "java-project-context-v3";
  context.providers[0] = { ...context.providers[0]!, providerId: "gradle-effective-v1", status: "available" };
  const sourceSet = { ...context.modules[0]!.sourceSets[0]!, kind: "main" as const, id: "main",
    compilerOptionsAvailability: "complete" as const };
  context.modules = ["app", "tools/app"].map(module => ({
    providerId: "gradle-effective-v1", id: `build-${module}::app`, name: "app",
    projectPath: ":app", root: `nested/${module}`, sourceSets: [sourceSet],
  }));
  const gradleDiscovery = { ...capabilities, methods: capabilities.methods!.map(method => ({
    ...method, features: { ...method.features, javaSavedWorkspaceSymbolsEvaluatedGradleV1: true },
  })) };
  const { result, rerender } = renderHook(({ discovery }) => useSavedJavaSymbolSearch({
    ...authority, capabilities: discovery, context, settings, buildRevision: 0, ready: true,
    getWorkspace: () => ({ ...authority, isSwitching: false, isMetadataLoading: false }),
    inputsCurrent: () => true,
    readSaved: vi.fn(),
    bufferMatches: vi.fn(),
    navigate: vi.fn(),
    port: { query: vi.fn(), cancel: vi.fn() },
  }), { initialProps: { discovery: capabilities } });
  expect(result.current.available).toBe(false);
  rerender({ discovery: gradleDiscovery });
  expect(result.current.available).toBe(true);
  act(() => result.current.open());
  expect(result.current.dialog?.scopes.map(option => [option.scope.moduleId, option.label])).toEqual([
    ["build-app::app", ":app (nested/app) · Main"],
    ["build-tools/app::app", ":app (nested/tools/app) · Main"],
  ]);
  rerender({ discovery: capabilities });
  expect(result.current.dialog).toBeUndefined();
});
