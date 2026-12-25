import { describe, expect, it, vi } from "vitest";
import type { JavaSavedSymbolRequest } from "@ide/contracts";
import { invokeTauri } from "./errors";
import { TauriJavaSavedSymbolsAdapter } from "./java-saved-symbols-tauri";

vi.mock("./errors", () => ({ invokeTauri: vi.fn() }));

const request: JavaSavedSymbolRequest = {
  workspaceId: "workspace", generation: 1, requestId: "search-1", query: "Engine", limit: 50,
  projectContext: {
    projectPath: "app", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [],
    contextSchemaVersion: "java-project-context-v2", snapshotHash: "a".repeat(64),
    contextHash: "b".repeat(64), platformIdentities: ["c".repeat(64)],
  },
  scope: { providerId: "maven-effective-v1", moduleId: "app", sourceSetId: "test" },
};

function ready() {
  return {
    workspaceId: request.workspaceId, generation: 1, requestId: request.requestId, status: "ready",
    result: { indexGeneration: 3, contextHash: request.projectContext.contextHash,
      snapshotHash: request.projectContext.snapshotHash, provenanceHash: "d".repeat(64),
      scope: { ...request.scope }, sourceSetKind: "test", coverage: "declarations", total: 1, truncated: false,
      symbols: [{ id: "example.Engine#map(long)", name: "map", kind: "method", location: {
        path: "app/src/test/java/example/Engine.java", contentSha256: "e".repeat(64),
        range: { start: { line: 2, character: 25 }, end: { line: 2, character: 28 } },
      } }] },
  };
}

describe("Tauri saved Java symbols", () => {
  it("preserves scoped identities, the exact UTF-16 range and source digest", async () => {
    const reply = ready();
    vi.mocked(invokeTauri).mockResolvedValueOnce(reply);
    await expect(new TauriJavaSavedSymbolsAdapter().query(request)).resolves.toEqual({ status: "ready", result: reply.result });
  });

  it.each([
    (reply: ReturnType<typeof ready>) => { reply.result.scope.sourceSetId = "main"; },
    (reply: ReturnType<typeof ready>) => { reply.result.symbols[0].location.contentSha256 = ""; },
    (reply: ReturnType<typeof ready>) => { reply.result.symbols[0].location.path = "other/src/Engine.java"; },
    (reply: ReturnType<typeof ready>) => { reply.result.contextHash = "a".repeat(64); },
  ])("rejects declarations with invalid source or context evidence", async mutate => {
    const reply = ready();
    mutate(reply);
    vi.mocked(invokeTauri).mockResolvedValueOnce(reply);
    await expect(new TauriJavaSavedSymbolsAdapter().query(request)).rejects.toThrow(/invalid or uncorrelated/i);
  });

  it("preserves a refusal without turning it into an empty declaration result", async () => {
    const message = "Saved inputs changed. Synchronize and retry.";
    vi.mocked(invokeTauri).mockResolvedValueOnce({ ...ready(), status: "refused", result: null, message });
    await expect(new TauriJavaSavedSymbolsAdapter().query(request)).resolves.toEqual({ status: "refused", message });
  });
});
