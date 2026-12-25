import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { JavaStaticCompletionResult } from "@ide/contracts";
import { javaProjectContextResponse } from "../../../../../tests/story/fixtures/java-project-context-response";
import { useJavaEditorAssistance } from "./useJavaEditorAssistance";

it("retires an outstanding completion when the person requests a signature, and accepts only the new proposal", async () => {
  const path = "Main.java";
  const text = "class Main { String result = Runner.pen; }";
  const start = text.indexOf("pen");
  const end = start + 3;
  const item = { label: "pending", detail: "String pending()", start, end };
  const result = { status: "ready", incomplete: true, items: [item] } as const;
  const scope = { workspaceId: "workspace", generation: 1 };
  const settings = { projectPath: "", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const { context } = javaProjectContextResponse({ ...settings, ...scope, requestId: "context" });
  let finishOld!: (result: JavaStaticCompletionResult) => void;
  const queryStaticCompletion = vi.fn<Parameters<typeof useJavaEditorAssistance>[0]["port"]["queryStaticCompletion"]>()
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  const cancel = vi.fn(async () => {});
  const updateContent = vi.fn();
  const revealCaret = vi.fn();
  const hook = renderHook(({ canShowSignature }) => useJavaEditorAssistance({
    canShowSignature, canCompleteStaticMethod: true, runtimeIdentity: "runtime",
    port: {
      queryStaticCompletion, cancel,
      querySignatureHelp: async () => ({ status: "refused", message: "There is no method call at this point." }),
    },
    editor: {
      cursorPosition: () => ({ line: 1, column: end + 1 }),
      captureEditorBuffers: () => ({
        documents: [{ path, text, version: 5, isDirty: true }],
        verify: () => {}, isDocumentCurrent: () => true,
      }),
      updateContent,
    },
    getActivePath: () => path,
    getWorkspace: () => ({ ...scope, isSwitching: false }),
    getProject: () => ({ settings, context }),
    getProjectRevision: () => 1,
    projectBlock: () => undefined,
    captureBuildInputs: () => () => true,
    subscribeEditor: () => () => {},
    retireContext: vi.fn(),
    revealCaret,
  }), { initialProps: { canShowSignature: true } });
  const previousSignatureCommand = hook.result.current.showSignature;
  act(() => hook.result.current.completeStaticMethod());
  expect(hook.result.current.completionNotice).toEqual({ status: "loading" });
  hook.rerender({ canShowSignature: false });
  act(previousSignatureCommand);
  expect(cancel).not.toHaveBeenCalled();
  expect(hook.result.current.completionNotice).toEqual({ status: "loading" });
  hook.rerender({ canShowSignature: true });
  await act(async () => hook.result.current.showSignature());
  expect(cancel).toHaveBeenCalledWith(queryStaticCompletion.mock.calls[0][0].requestId);
  expect(hook.result.current.signatureNotice?.status).toBe("refused");
  await act(async () => finishOld(result));
  expect(hook.result.current.completionNotice).toBeNull();
  act(() => hook.result.current.acceptCompletion(result, item));
  expect(updateContent).not.toHaveBeenCalled();

  const latest = { ...result };
  queryStaticCompletion.mockResolvedValueOnce(latest);
  await act(async () => hook.result.current.completeStaticMethod());
  expect(hook.result.current.signatureNotice).toBeNull();
  act(() => hook.result.current.acceptCompletion(latest, item));
  expect(updateContent).toHaveBeenCalledOnce();
  expect(updateContent).toHaveBeenCalledWith(path, text.replace("Runner.pen", "Runner.pending"));
  expect(revealCaret).toHaveBeenCalledWith(path, { lineNumber: 1, column: start + "pending".length + 1 });
});
