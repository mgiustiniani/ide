import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { supportsSavedCCursorNavigation, type RefactorKitCapabilities, type SavedCSymbolApproval, type SavedCSymbolResult } from "@ide/contracts";
import { useSavedCSymbolQueries, type SavedCSymbolDependencies } from "./useSavedCSymbolQueries";

const capabilities: RefactorKitCapabilities = {
  api: "refactorkit", apiVersion: "0.2", provider: "refactorkit", providerVersion: "0.8.0",
  javaImportExternalClass: {
    supported: false, targetDirectory: false, preview: false, apply: false, rollback: false,
    stability: "experimental",
  },
  methods: [{
    name: "symbol.search", stability: "beta-contract", requiresProject: true, writesWorkspace: false,
    features: { cSavedCompilerSnapshotV1: true, cUtf16Columns: true, cCapturedDeclarations: true },
  }],
};
const cursorMethod = {
  name: "intelligence.query", stability: "experimental", requiresProject: true, writesWorkspace: false,
  features: { cSavedCompilerPositionNavigationV1: true },
};

it("offers C cursor navigation only from the read-only position capability", () => {
  expect(supportsSavedCCursorNavigation(capabilities)).toBe(false);
  expect(supportsSavedCCursorNavigation({ ...capabilities, methods: [{ ...cursorMethod, features: { definitionAtPosition: true } }] })).toBe(false);
  expect(supportsSavedCCursorNavigation({ ...capabilities, methods: [{ ...cursorMethod, writesWorkspace: true }] })).toBe(false);
  expect(supportsSavedCCursorNavigation({ ...capabilities, methods: [cursorMethod] })).toBe(true);
});

it("pre-fills C toolchain paths from PATH detection without auto-approving", async () => {
  const detect = vi.fn().mockResolvedValue({
    clang: "/usr/bin/clang",
    clangd: "/usr/bin/clangd",
    clangFormat: "/usr/bin/clang-format",
  });
  const approve = vi.fn<(approval: SavedCSymbolApproval) => Promise<void>>().mockResolvedValue();
  const hook = renderHook(useSavedCSymbolQueries, {
    initialProps: {
      port: {
        detectSavedCToolchain: detect,
        approveSavedCSymbolSession: approve,
        withdrawSavedCSymbolSession: vi.fn(async () => {}),
        querySavedCSymbols: vi.fn(),
        cancelSavedCSymbolQuery: vi.fn(async () => {}),
      },
      capabilities,
      active: true,
      workspaceInfo: { id: "c-project", name: "C Project", rootPath: "/workspace", authorityRevision: 1 },
      workspaceGeneration: 1,
      getWorkspaceContext: () => ({
        workspaceId: "c-project", generation: 1, isMetadataLoading: false, isSwitching: false,
      }),
      hasUnsavedInputs: () => false,
      openLocation: vi.fn(),
    } satisfies SavedCSymbolDependencies,
  });

  await act(() => hook.result.current.detectToolchain());
  expect(detect).toHaveBeenCalledOnce();
  expect(hook.result.current.toolchain).toEqual({
    clang: "/usr/bin/clang",
    clangd: "/usr/bin/clangd",
    clangFormat: "/usr/bin/clang-format",
  });
  expect(hook.result.current.approved).toBe(false);
  expect(approve).not.toHaveBeenCalled();
  expect(hook.result.current.canApprove).toBe(true);
});

function setup() {
  const approve = vi.fn<(approval: SavedCSymbolApproval) => Promise<void>>().mockResolvedValue();
  const withdraw = vi.fn(async (_id: string) => {});
  const query = vi.fn().mockResolvedValue({ kind: "search", declarations: [], coverage: null } satisfies SavedCSymbolResult);
  const cancel = vi.fn(async (_id: string) => {});
  const dependencies = (revision: number): SavedCSymbolDependencies => ({
    port: {
      approveSavedCSymbolSession: approve, withdrawSavedCSymbolSession: withdraw,
      querySavedCSymbols: query, cancelSavedCSymbolQuery: cancel,
    },
    capabilities, active: true,
    workspaceInfo: { id: "c-project", name: "C Project", rootPath: "/workspace", authorityRevision: revision },
    workspaceGeneration: revision,
    getWorkspaceContext: () => ({
      workspaceId: "c-project", generation: revision, isMetadataLoading: false, isSwitching: false,
    }),
    hasUnsavedInputs: () => false,
    openLocation: vi.fn(),
  });
  const hook = renderHook(useSavedCSymbolQueries, { initialProps: dependencies(1) });
  act(() => {
    hook.result.current.updateToolchain("clang", "/tools/clang");
    hook.result.current.updateToolchain("clangd", "/tools/clangd");
    hook.result.current.updateToolchain("clangFormat", "/tools/clang-format");
  });
  return { ...hook, approve, withdraw, query, cancel, dependencies };
}

it("retires the old approval if native authorization finishes after workspace reactivation", async () => {
  const hook = setup();
  let resolve!: () => void;
  hook.approve.mockImplementationOnce(() => new Promise<void>(done => { resolve = done; }));
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.approve(true); });
  expect(hook.result.current.approved).toBe(false);
  const old = hook.approve.mock.calls[0]![0];
  hook.rerender(hook.dependencies(2));
  expect(hook.withdraw).toHaveBeenCalledWith(old.approvalId);
  await act(async () => { await hook.result.current.approve(true); });
  const current = hook.approve.mock.calls[1]![0];
  await act(async () => { resolve(); await pending; });
  expect(hook.result.current.approved).toBe(true);
  expect(hook.withdraw.mock.calls.every(([id]) => id === old.approvalId)).toBe(true);
  await act(async () => { await hook.result.current.submit({ kind: "search", query: "square" }); });
  expect(hook.query).toHaveBeenCalledWith(expect.objectContaining({ approvalId: current.approvalId }));
});

it("retires the query and drops its late response when approval is withdrawn", async () => {
  const hook = setup();
  await act(async () => { await hook.result.current.approve(true); });
  let resolve!: (result: SavedCSymbolResult) => void;
  hook.query.mockImplementationOnce(() => new Promise<SavedCSymbolResult>(done => { resolve = done; }));
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.submit({ kind: "search", query: "square" }); });
  const { approvalId, requestId } = hook.query.mock.calls[0]![0];
  await act(async () => { await hook.result.current.approve(false); });
  expect(hook.withdraw).toHaveBeenCalledWith(approvalId);
  expect(hook.cancel).toHaveBeenCalledWith(requestId);
  await act(async () => { resolve({ kind: "search", declarations: [], coverage: null }); await pending; });
  expect(hook.result.current.search).toBeNull();
  expect(hook.result.current.busy).toBe(false);
});

it("opens the feedback view for a current refused cursor query", async () => {
  const hook = setup();
  const feedback = vi.fn();
  hook.rerender({
    ...hook.dependencies(1),
    capabilities: { ...capabilities, methods: [...(capabilities.methods ?? []), cursorMethod] },
    showCursorFeedback: feedback,
  });
  await act(async () => { await hook.result.current.approve(true); });
  hook.query.mockRejectedValueOnce(new Error("RefactorKit found no unique captured C declaration at the cursor."));
  await act(async () => {
    await hook.result.current.submit({
      kind: "definitionAtCursor", source: { path: "first.c", position: { line: 1, character: 0 }, text: "\n" },
    });
  });
  expect(feedback).toHaveBeenCalledTimes(1);
  expect(hook.result.current.error).toMatch(/no unique captured C declaration/);
});

it("discards a definition and references that arrive after the saved cursor retires", async () => {
  const hook = setup();
  const feedback = vi.fn();
  hook.rerender({
    ...hook.dependencies(1),
    capabilities: { ...capabilities, methods: [cursorMethod] },
    showCursorFeedback: feedback,
  });
  await act(async () => { await hook.result.current.approve(true); });
  let resolve!: (value: SavedCSymbolResult) => void;
  hook.query.mockImplementationOnce(() => new Promise<SavedCSymbolResult>(done => { resolve = done; }));
  const point = { line: 0, character: 4 };
  const path = "square.c";
  let retired = false;
  let retire!: () => void;
  let pending!: Promise<void>;
  act(() => {
    pending = hook.result.current.submit({ kind: "referencesAtCursor", source: { path, position: point, text: "int square;" } }, {
      isCurrent: () => !retired,
      subscribe: listener => { retire = listener; return () => {}; },
    });
  });
  retired = true;
  act(() => retire());
  expect(hook.cancel).toHaveBeenCalledWith(hook.query.mock.calls[0]?.[0].requestId);
  await act(async () => {
    resolve({
      kind: "cursorReferences", locations: [],
      definition: { path, start: point, end: { line: 0, character: 10 } },
      authority: { path, position: point, sha256: "a".repeat(64), snapshotHash: "b".repeat(64),
        compilationContextHash: "c".repeat(64), symbol: "square" },
    });
    await pending;
  });
  expect(hook.result.current.references).toBeNull();
  expect(feedback).not.toHaveBeenCalled();
});
