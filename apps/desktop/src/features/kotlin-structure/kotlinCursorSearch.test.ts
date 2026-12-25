import { describe, expect, it, vi } from "vitest";
import type { KotlinDraftCallHierarchyResult, KotlinStructureRequest } from "@ide/contracts";
import { readKotlinDraftCallHierarchy } from "@ide/tauri-adapters";
import { readDraftKotlinCursorSearch } from "./kotlinCursorSearch";

vi.mock("@ide/tauri-adapters", () => ({ readKotlinDraftCallHierarchy: vi.fn() }));

const base: KotlinStructureRequest = {
  workspaceId: "workspace", workspaceGeneration: 1, projectPath: ".", sdkHome: "/jdk",
  mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [],
  path: "src/main/kotlin/Runner.kt", requestId: "call-hierarchy-1", text: "fun run() = Input.value()",
};
const javaPeer = { path: "src/main/java/Input.java", version: 3, text: "class Input {}" };
const draft = { text: base.text, position: { line: 0, character: 4 }, version: 2, companions: [javaPeer] };
const scope = { script: false, javaDraftUsages: false, mixedDraftUsages: false, hasJavaDrafts: true, hasKotlinDrafts: false };
const range = { start: draft.position, end: { ...draft.position, character: 7 } };
const hierarchy: KotlinDraftCallHierarchyResult = {
  kind: "callHierarchy", requestId: base.requestId, path: base.path, version: draft.version,
  scopeComplete: true, root: { name: "run", path: base.path, range },
  callers: [], callees: [], savedFiles: {}, draftVersions: { [javaPeer.path]: javaPeer.version },
};
const signal = new AbortController().signal;
const readCurrent = <Result>(read: (signal?: AbortSignal) => Promise<Result>) => read(signal);

describe("Kotlin draft cursor search", () => {
  it.each([
    [false, "Java drafts"],
    [true, "Kotlin and Java drafts"],
  ])("describes the admitted languages when Kotlin is dirty: %s", async (hasKotlinDrafts, description) => {
    vi.mocked(readKotlinDraftCallHierarchy).mockResolvedValueOnce(hierarchy);

    const outcome = await readDraftKotlinCursorSearch("callHierarchy", base, draft, readCurrent, {
      ...scope, hasKotlinDrafts,
    });

    expect(readKotlinDraftCallHierarchy).toHaveBeenLastCalledWith(base, draft, signal);
    expect(outcome?.message).toContain(`Includes ${description}.`);
    expect(outcome?.result.groups[0].locations).toEqual([hierarchy.root]);
    expect(outcome?.result.draftVersions).toEqual(hierarchy.draftVersions);
  });

  it.each([
    { requestId: "previous-query" },
    { path: javaPeer.path },
    { version: draft.version - 1 },
  ])("rejects a reply for a different capture: %j", async change => {
    vi.mocked(readKotlinDraftCallHierarchy).mockResolvedValueOnce({ ...hierarchy, ...change });

    await expect(readDraftKotlinCursorSearch("callHierarchy", base, draft, readCurrent, scope))
      .rejects.toThrow("unrelated Kotlin draft search result");
  });
});
