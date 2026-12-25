import { renderHook } from "@testing-library/react";
import type { JavaCallHierarchyResponse, JavaSemanticRequest } from "@ide/contracts";
import type { JavaEditorSemantics } from "@ide/ui";
import { describe, expect, it, vi } from "vitest";
import { useJavaLanguageServiceNavigation } from "./useJavaLanguageServiceNavigation";

const path = "src/Caller.java";
const target = { path: "src/Target.java", range: { start: { line: 2, character: 4 }, end: { line: 2, character: 8 } } };
const document = { path, uri: "file:///workspace/src/Caller.java", version: 5 };

function calls(request: JavaSemanticRequest): JavaCallHierarchyResponse {
  return { ok: true, requestId: request.requestId, result: {
    provider: "jdtls", providerVersion: null, workspaceId: request.workspaceId, generation: request.generation, document,
    direction: "outgoing", entries: [{ name: "target", kind: "method", location: target, callSites: [] }],
    isTruncated: false,
  } };
}

function setup() {
  const editor = { activeFilePath: path, bufferLifetimes: new Map([[path, Symbol()]]),
    contents: { [path]: "class Caller {}" }, cursorPositions: { [path]: { line: 4, column: 8 } } };
  const workspace = { workspaceId: "workspace", generation: 1, isSwitching: false, isMetadataLoading: false };
  const callHierarchy = vi.fn<NonNullable<JavaEditorSemantics["callHierarchy"]>>();
  const cancel = vi.fn();
  const service = { context: { workspaceId: workspace.workspaceId, generation: 2, document }, callHierarchy, cancel };
  const navigate = vi.fn(async (_: typeof target, current: (afterOpen: boolean) => boolean) => {
    editor.activeFilePath = target.path;
    return current(true);
  });
  const hook = renderHook(({ semantics }) => useJavaLanguageServiceNavigation({
    semantics: semantics as unknown as JavaEditorSemantics, getWorkspaceContext: () => workspace,
    getEditorState: () => editor, navigate,
  }), { initialProps: { semantics: service } });
  return { ...hook, workspace, editor, service, callHierarchy, cancel, navigate };
}

describe("Java language service cursor navigation", () => {
  it("uses the JDT LS session and exact UTF-16 position, then opens its reviewed result", async () => {
    const { result, callHierarchy, navigate } = setup();
    callHierarchy.mockImplementation(async request => calls(request));

    expect(await result.current.callHierarchy("outgoing")).toMatchObject({ ok: true });
    expect(callHierarchy).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "workspace", generation: 2, document, position: { line: 3, character: 7 }, direction: "outgoing",
    }));
    expect(await result.current.navigateCallHierarchy({ ...target })).toBe(false);
    expect(await result.current.navigateCallHierarchy(target)).toBe(true);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it.each(["tab", "buffer", "cursor", "workspace", "session"] as const)(
    "refuses a late call hierarchy response when the %s changed", async change => {
      const { result, editor, workspace, service, callHierarchy, navigate, rerender } = setup();
      let finish!: () => void;
      callHierarchy.mockImplementation(request => new Promise(resolve => { finish = () => resolve(calls(request)); }));
      const query = result.current.callHierarchy("outgoing");
      switch (change) {
        case "tab": editor.activeFilePath = target.path; break;
        case "buffer": editor.bufferLifetimes.set(path, Symbol()); break;
        case "cursor": editor.cursorPositions[path].column += 1; break;
        case "workspace": workspace.generation += 1; break;
        case "session": rerender({ semantics: { ...service, context: { ...service.context, generation: 3 } } }); break;
      }
      finish();
      expect(await query).toMatchObject({ ok: false, error: { kind: "stale-version" } });
      expect(await result.current.navigateCallHierarchy(target)).toBe(false);
      expect(navigate).not.toHaveBeenCalled();
    },
  );

  it("cancels the superseded request and keeps the response from its replacement", async () => {
    const { result, callHierarchy, cancel } = setup();
    let finish!: () => void;
    callHierarchy.mockImplementationOnce(request => new Promise(resolve => { finish = () => resolve(calls(request)); }));
    callHierarchy.mockImplementationOnce(async request => calls(request));
    const previous = result.current.callHierarchy("incoming");
    expect(await result.current.callHierarchy("outgoing")).toMatchObject({ ok: true });
    expect(cancel).toHaveBeenCalledExactlyOnceWith(callHierarchy.mock.calls[0]![0].cancellationId);
    finish();
    expect(await previous).toMatchObject({ ok: false, error: { kind: "stale-version" } });
    expect(await result.current.navigateCallHierarchy(target)).toBe(true);
  });
});
