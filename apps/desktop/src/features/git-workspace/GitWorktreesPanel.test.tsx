import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type {
  GitWorkspaceAddWorktreeRequest,
  GitWorkspaceRemoveWorktreeRequest,
  GitWorkspaceWorktreesSnapshot,
} from "@ide/contracts";
import { GitWorkspacePanel } from "./GitWorkspacePanel";
import { useGitWorkspaceController } from "./useGitWorkspaceController";
import { gitFixture } from "./gitWorkspace.fixture";

function makeWorktrees(entries: GitWorkspaceWorktreesSnapshot["worktrees"]): GitWorkspaceWorktreesSnapshot {
  return {
    activation: 1,
    repositoryRoot: "/workspace",
    worktrees: entries,
  };
}

function harness(options?: {
  registered?: Array<{ id: string; rootPath: string }>;
  initial?: GitWorkspaceWorktreesSnapshot["worktrees"];
}) {
  const snapshot = gitFixture();
  const baseEntries = options?.initial ?? [
    {
      path: "/workspace",
      head: "1".repeat(40),
      branch: "develop",
      bare: false,
      detached: false,
      locked: false,
      prunable: false,
      isCurrent: true,
    },
    {
      path: "/workspace/.worktrees/feat-open",
      head: "2".repeat(40),
      branch: "feat/open",
      bare: false,
      detached: false,
      locked: false,
      prunable: false,
      isCurrent: false,
    },
  ];
  const port = {
    inspect: vi.fn(async () => snapshot),
    review: vi.fn(async () => {
      throw new Error("unused");
    }),
    mutate: vi.fn(async () => snapshot),
    worktrees: vi.fn(async () => makeWorktrees(baseEntries)),
    addWorktree: vi.fn(async (request: GitWorkspaceAddWorktreeRequest) =>
      makeWorktrees([
        ...baseEntries,
        {
          path: `/workspace/${request.path}`,
          head: "3".repeat(40),
          branch: request.branch,
          bare: false,
          detached: false,
          locked: false,
          prunable: false,
          isCurrent: false,
        },
      ]),
    ),
    removeWorktree: vi.fn(async (request: GitWorkspaceRemoveWorktreeRequest) =>
      makeWorktrees(baseEntries.filter((item) => item.path !== request.worktreePath)),
    ),
  };
  const openWorkspaceById = vi.fn(async () => {});
  const onTransitionBlockReason = vi.fn();

  function Component() {
    const controller = useGitWorkspaceController({
      port,
      workspace: { id: "ws-main", rootPath: "/workspace", name: "Workspace" },
      generation: 1,
      getContext: () => ({
        workspaceId: "ws-main",
        generation: 1,
        isSwitching: false,
        isMetadataLoading: false,
      }),
      isDirty: () => false,
      canMutate: () => true,
      openFile: vi.fn(async () => true),
      registeredWorkspaces: options?.registered ?? [
        { id: "ws-main", rootPath: "/workspace" },
        { id: "ws-feat", rootPath: "/workspace/.worktrees/feat-open" },
      ],
      openWorkspaceById,
      onTransitionBlockReason,
      beginBranchSwitch: () => ({
        reconcile: async () => undefined,
        release: () => {},
      }),
    });
    return <GitWorkspacePanel controller={controller} />;
  }

  return { Component, port, openWorkspaceById, onTransitionBlockReason };
}

async function openAndList(Component: () => JSX.Element) {
  render(<Component />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Trust/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
  });
  fireEvent.click(screen.getByRole("tab", { name: "Worktrees" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "List worktrees" }));
  });
}

it("creates a linked worktree with branch and relative path and clears inputs", async () => {
  const h = harness();
  await openAndList(h.Component);

  fireEvent.change(screen.getByLabelText("Worktree branch name"), {
    target: { value: "feat/new" },
  });
  fireEvent.change(screen.getByLabelText("Worktree relative path"), {
    target: { value: ".worktrees/feat-new" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create worktree" }));
  });

  expect(h.port.addWorktree).toHaveBeenCalledWith({
    workspacePath: "/workspace",
    trusted: true,
    activation: 1,
    path: ".worktrees/feat-new",
    branch: "feat/new",
    createBranch: true,
  });
  expect((screen.getByLabelText("Worktree branch name") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("Worktree relative path") as HTMLInputElement).value).toBe("");
  expect(screen.getByText("/workspace/.worktrees/feat-new")).toBeDefined();
});

it("opens a registered linked worktree via the guarded workspace switcher", async () => {
  const h = harness();
  await openAndList(h.Component);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Open workspace" }));
  });
  expect(h.openWorkspaceById).toHaveBeenCalledWith("ws-feat");
});

it("requires explicit confirmation before removing a non-current worktree", async () => {
  const h = harness({ registered: [{ id: "ws-main", rootPath: "/workspace" }] });
  await openAndList(h.Component);

  expect(screen.getByText(/Use Open Folder… to register this worktree/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
  expect(h.port.removeWorktree).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove" }));
  });
  expect(h.port.removeWorktree).toHaveBeenCalledWith({
    workspacePath: "/workspace",
    trusted: true,
    activation: 1,
    worktreePath: "/workspace/.worktrees/feat-open",
  });
  expect(screen.queryByText("/workspace/.worktrees/feat-open")).toBeNull();
});
