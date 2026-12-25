import { act, renderHook } from "@testing-library/react";
import type { EditorTab, JavaEffectiveProjectContext, RefactorKitCapabilities } from "@ide/contracts";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";
import { buildProjectModel } from "./useJavaProjectModelController";
import type { JavaProjectRefactoringRequest } from "./javaProjectRefactoringTarget";
import { useJavaProjectRefactoringActions } from "./useJavaProjectRefactoringActions";

const sourceRoot = "maven/app/src/main/java";
const path = `${sourceRoot}/pkg/Account.java`;

function deferredOpen() {
  let resolve!: (opened: boolean) => void;
  const promise = new Promise<boolean>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function setup() {
  const model = buildProjectModel([
    { path, line: 2, qualifiedName: "pkg.Account", kind: "CLASS" },
    { path, line: 4, qualifiedName: "pkg.Account.amount", kind: "FIELD" },
  ]);
  const capabilities: RefactorKitCapabilities = {
    api: "refactorkit", apiVersion: "0.2", provider: "refactorkit", providerVersion: "0.8.0",
    javaImportExternalClass: {
      supported: false, targetDirectory: false, preview: false, apply: false, rollback: false,
      stability: "experimental",
    },
    javaContextRefactoring: {
      schemaVersion: 1, requiresExplicitContext: true, sourceAuthority: "saved-snapshot",
      renderedDiff: true, rollbackAuthority: true,
      operations: ["moveClass", "safeDelete", "encapsulateField", "movePackage", "moveSourceRoot"],
    },
    methods: [
      {
        name: "project.context", stability: "stable", requiresProject: true, writesWorkspace: false,
        features: { javaRefactoringsUseContextAuthority: true, managedMutationAuthority: true },
      },
      { name: "refactor.preview", stability: "stable", requiresProject: true, writesWorkspace: false },
    ],
  };
  const workspace: WorkspaceContextSnapshot = {
    workspaceId: "workspace", generation: 1, isSwitching: false, isMetadataLoading: false,
  };
  let revision = 1;
  const tabs: EditorTab[] = [];
  const context = {
    status: "available", schemaVersion: "java-project-context-v3",
    modules: [{ sourceSets: [{ sourceRoots: [sourceRoot], generatedSourceRoots: ["maven/generated"] }] }],
  } as JavaEffectiveProjectContext;
  const open = vi.fn();
  const navigate = vi.fn<Parameters<typeof useJavaProjectRefactoringActions>[0]["navigate"]>();
  const setStatus = vi.fn<Parameters<typeof useJavaProjectRefactoringActions>[0]["setStatus"]>();
  const deps: Parameters<typeof useJavaProjectRefactoringActions>[0] = {
    ...workspace, getWorkspaceContext: () => ({ ...workspace }),
    capabilities, model, refactoring: { dialog: null, open }, navigate, setStatus,
    isWriting: () => false, getTabs: () => tabs,
    project: {
      settings: { projectPath: "maven", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] },
      context, getContextRevision: () => revision, getProjectSyncRequirement: () => undefined,
    },
  };
  const hook = renderHook(useJavaProjectRefactoringActions, { initialProps: deps });
  const move: JavaProjectRefactoringRequest = { operation: "move-class", type: model.classes[0]! };
  const field: JavaProjectRefactoringRequest = { operation: "encapsulate-field", field: model.symbols.find(
    (symbol) => symbol.kind === "FIELD",
  )! };
  return {
    ...hook, workspace, move, field, model, deps, open, navigate, tabs, setStatus,
    resynchronize: () => { revision++; },
  };
}

describe("Java Project refactoring actions", () => {
  it.each(["project revision", "workspace generation", "provider capability", "project model"] as const)(
    "retires a declaration review before the file opens when the %s changes",
    async (change) => {
      const { result, rerender, deps, workspace, resynchronize, move, open, navigate } = setup();
      const pending = deferredOpen();
      navigate.mockReturnValue(pending.promise);
      let review!: Promise<void>;
      act(() => { review = result.current.review(move); });
      const canOpen = navigate.mock.calls[0]![2];
      expect(canOpen()).toBe(true);

      if (change === "project revision") resynchronize();
      if (change === "workspace generation") {
        workspace.generation++;
        rerender({ ...deps, generation: workspace.generation });
      }
      if (change === "provider capability") rerender({ ...deps, capabilities: null });
      if (change === "project model") rerender({ ...deps, model: null });
      expect(canOpen()).toBe(false);
      await act(async () => { pending.resolve(true); await review; });
      expect(open).not.toHaveBeenCalled();
    },
  );

  it("keeps the newer field review when an older class navigation finishes", async () => {
    const { result, move, field, navigate, open } = setup();
    const pending = deferredOpen();
    navigate.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(true);
    let first!: Promise<void>;
    act(() => { first = result.current.review(move); });
    await act(() => result.current.review(field));
    expect(navigate.mock.calls[0]![2]()).toBe(false);
    await act(async () => { pending.resolve(true); await first; });
    expect(open).toHaveBeenCalledExactlyOnceWith(
      "encapsulate-field", { kind: "member", path, identity: "pkg.Account.amount" }, undefined, undefined,
    );
  });

  it("refuses a newly dirty Java buffer in the reviewed project and leaves its review unopened", async () => {
    const { result, move, navigate, open, tabs, setStatus } = setup();
    const pending = deferredOpen();
    navigate.mockReturnValue(pending.promise);
    let review!: Promise<void>;
    act(() => { review = result.current.review(move); });
    const dirty = `${sourceRoot}/pkg/Draft.java`;
    tabs.push({ filePath: dirty, isDirty: true, isActive: false });
    expect(navigate.mock.calls[0]![2]()).toBe(false);
    await act(async () => { pending.resolve(false); await review; });
    expect(open).not.toHaveBeenCalled();
    const updateStatus = setStatus.mock.lastCall?.[0];
    expect(typeof updateStatus === "function" && updateStatus(`Opening ${path}:2…`)).toContain(`Save ${dirty}`);
  });

  it("accepts current package and ordinary source-root targets and refuses generated roots", async () => {
    const { result, model, open, navigate } = setup();
    await act(() => result.current.review({ operation: "move-package", pkg: model.packages.find(
      (pkg) => pkg.name === "pkg",
    )! }));
    await act(() => result.current.review({ operation: "move-source-root", sourceRoot }));
    await act(() => result.current.review({ operation: "move-source-root", sourceRoot: "maven/generated" }));
    expect(navigate).not.toHaveBeenCalled();
    expect(open.mock.calls).toEqual([
      ["move-package", { kind: "package", path, identity: "pkg" }, undefined,
        { operation: "move-package", fromPackage: "pkg", toPackage: "" }],
      ["move-source-root", { kind: "source-root", path: sourceRoot, identity: sourceRoot }, undefined,
        { operation: "move-source-root", to: "" }],
    ]);
  });

  it("reviews the exact saved declarations when the Java project is at the workspace root", async () => {
    const { result, rerender, deps, model, field, move, open, navigate, tabs, setStatus } = setup();
    rerender({ ...deps, project: { ...deps.project, settings: { ...deps.project.settings, projectPath: "" } } });
    navigate.mockResolvedValue(true);
    const pkg = model.packages.find((entry) => entry.name === "pkg")!;
    const requests: JavaProjectRefactoringRequest[] = [
      move, { operation: "safe-delete", type: model.classes[0]! }, field, { operation: "move-package", pkg },
    ];
    for (const request of requests) {
      expect(result.current.canReview(request)).toBe(true);
      await act(() => result.current.review(request));
    }

    expect(open.mock.calls).toEqual([
      ["move-class", { kind: "class", path, identity: "pkg.Account" }, undefined, undefined],
      ["safe-delete", { kind: "class", path, identity: "pkg.Account" }, undefined, undefined],
      ["encapsulate-field", { kind: "member", path, identity: "pkg.Account.amount" }, undefined, undefined],
      ["move-package", { kind: "package", path, identity: "pkg" }, undefined,
        { operation: "move-package", fromPackage: "pkg", toPackage: "" }],
    ]);
    open.mockClear();
    const dirty = "other-module/src/main/java/Draft.java";
    tabs.push({ filePath: dirty, isDirty: true, isActive: false });
    await act(() => result.current.review(requests[3]!));
    expect(setStatus).toHaveBeenLastCalledWith(`Save ${dirty} before reviewing a package move from the saved project model.`);
    expect(open).not.toHaveBeenCalled();
  });

  it.each(["/", "./", ".", "../maven", "other"])(
    "refuses to review a declaration outside the selected project %s",
    async (projectPath) => {
      const { result, rerender, deps, move, open, navigate } = setup();
      rerender({ ...deps, project: { ...deps.project, settings: { ...deps.project.settings, projectPath } } });
      expect(result.current.canReview(move)).toBe(false);
      await act(() => result.current.review(move));
      expect(navigate).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    },
  );
});
