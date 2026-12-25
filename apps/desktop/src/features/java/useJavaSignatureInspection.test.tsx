import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { JavaSignatureQuery, JavaSignatureQueryResult } from "@ide/contracts";
import { javaProjectContextResponse } from "../../../../../tests/story/fixtures/java-project-context-response";
import { useJavaSignatureInspection } from "./useJavaSignatureInspection";

function setup(contextAvailable = true) {
  const view = { line: 2, column: 8, workspaceId: "one", generation: 1, revision: 1, buffersCurrent: true, runtime: "first" };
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
  const retireContext = vi.fn();
  const hook = renderHook(() => useJavaSignatureInspection({
    enabled: true, port, runtimeIdentity: view.runtime, getActivePath: () => path,
    editor: {
      cursorPosition: () => ({ line: view.line, column: view.column }),
      captureEditorBuffers: () => ({
        documents: [{ path, text: "class Main {}", version: 5, isDirty: true }],
        verify: () => { if (!view.buffersCurrent) throw new Error("Buffer changed"); },
        isDocumentCurrent: () => view.buffersCurrent,
      }),
    },
    getWorkspace: () => ({ workspaceId: view.workspaceId, generation: view.generation, isSwitching: false }),
    getProject: () => ({ settings, context: contextAvailable ? context : null }), getProjectRevision: () => view.revision,
    projectBlock: () => undefined, captureBuildInputs: () => () => true,
    subscribeEditor: listener => { changed = listener; return () => {}; }, retireContext,
  }));
  act(() => { void hook.result.current.inspect(); });
  const reply = async (result: JavaSignatureQueryResult = { status: "ready", label: "int count()", activeParameter: null }) => {
    await act(async () => respond(result));
  };
  return { ...hook, view, port, reply, retireContext, changed: () => act(changed) };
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

it("cancels a pending signature when the RefactorKit runtime changes", async () => {
  const h = setup();
  h.view.runtime = "second";
  h.rerender();
  await h.reply();
  expect(h.result.current.notice).toBeNull();
  expect(h.port.cancel).toHaveBeenCalledTimes(1);
});

it("withdraws a displayed signature when the RefactorKit runtime changes", async () => {
  const h = setup();
  await h.reply();
  h.view.runtime = "second";
  h.rerender();
  expect(h.result.current.notice).toBeNull();
});

it("does not retire the current project for a refusal from the previous runtime", async () => {
  const h = setup();
  h.view.runtime = "second";
  h.rerender();
  await h.reply({ status: "unavailable", message: "Old context", projectContextRetired: true });
  expect(h.retireContext).not.toHaveBeenCalled();
  expect(h.result.current.notice).toBeNull();
});

it("keeps a signature during an equivalent runtime refresh", async () => {
  const h = setup();
  h.rerender();
  await h.reply();
  expect(h.result.current.notice?.status).toBe("ready");
  expect(h.port.cancel).not.toHaveBeenCalled();
});

it("offers project recovery without querying if the selected context is unavailable", () => {
  const h = setup(false);
  expect(h.result.current.notice).toMatchObject({ status: "unavailable" });
  expect(h.result.current.needsJavaProject).toBe(true);
  expect(h.port.querySignatureHelp).not.toHaveBeenCalled();
  h.view.runtime = "second";
  h.rerender();
  expect(h.result.current.needsJavaProject).toBe(false);
  expect(h.result.current.notice).toBeNull();
});

it("offers recovery for a current project retirement but not an ordinary binding refusal", async () => {
  const h = setup();
  await h.reply({ status: "refused", message: "No Java call here" });
  expect(h.result.current.needsJavaProject).toBe(false);
  act(() => { void h.result.current.inspect(); });
  await h.reply({ status: "refused", message: "The project changed", projectContextRetired: true });
  expect(h.result.current.needsJavaProject).toBe(true);
  expect(h.retireContext).toHaveBeenCalledExactlyOnceWith("The project changed");
});
