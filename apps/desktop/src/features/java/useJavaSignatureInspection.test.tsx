import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { JavaSignatureQuery, JavaSignatureQueryResult } from "@ide/contracts";
import { javaProjectContextResponse } from "../../../../../tests/story/fixtures/java-project-context-response";
import { useJavaSignatureInspection } from "./useJavaSignatureInspection";

function setup() {
  const view = { line: 2, column: 8, workspaceId: "one", generation: 1, revision: 1, buffersCurrent: true };
  const path = "Main.java";
  const settings = { projectPath: "", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const context = javaProjectContextResponse({ ...settings, workspaceId: "one", generation: 1, requestId: "ctx" }).context;
  let changed = () => {};
  let respond!: (result: JavaSignatureQueryResult) => void;
  const port = {
    querySignatureHelp: vi.fn((_request: JavaSignatureQuery) =>
      new Promise<JavaSignatureQueryResult>(resolve => { respond = resolve; })),
    cancel: vi.fn(async () => {}),
  };
  const hook = renderHook(() => useJavaSignatureInspection({
    enabled: true, port, getActivePath: () => path,
    editor: {
      cursorPosition: () => ({ line: view.line, column: view.column }),
      captureEditorBuffers: () => ({
        documents: [{ path, text: "class Main {}", version: 5, isDirty: true }],
        verify: () => { if (!view.buffersCurrent) throw new Error("Buffer changed"); },
        isDocumentCurrent: () => view.buffersCurrent,
      }),
    },
    getWorkspace: () => ({ workspaceId: view.workspaceId, generation: view.generation, isSwitching: false }),
    getProject: () => ({ settings, context }), getProjectRevision: () => view.revision,
    projectBlock: () => undefined, captureBuildInputs: () => () => true,
    subscribeEditor: listener => { changed = listener; return () => {}; }, retireContext: vi.fn(),
  }));
  act(() => { void hook.result.current.inspect(); });
  const reply = async () => {
    await act(async () => respond({ status: "ready", label: "int count()", activeParameter: null }));
  };
  return { ...hook, view, port, reply, changed: () => act(changed) };
}

it("presents a resolved signature for the exact captured editor position", async () => {
  const h = setup();
  expect(h.port.querySignatureHelp).toHaveBeenCalledWith(expect.objectContaining({
    document: { path: "Main.java", text: "class Main {}", version: 5 },
    position: { line: 1, character: 7 },
  }));
  await h.reply();
  expect(h.result.current.notice).toEqual({ status: "ready", label: "int count()", activeParameter: null });
});

it.each(["column", "workspaceId", "revision", "buffersCurrent"] as const)(
  "cancels the request and ignores its result when %s changes", async key => {
    const h = setup();
    Object.assign(h.view, { [key]: key === "buffersCurrent" ? false : key === "workspaceId" ? "two" : 10 });
    h.changed();
    await h.reply();
    expect(h.result.current.notice).toBeNull();
    expect(h.port.cancel).toHaveBeenCalledTimes(1);
  },
);
