import { act, render, screen, waitFor } from "@testing-library/react";
import type { WorkspaceInfo } from "@ide/contracts";
import type { PiWorkspaceAgentPort } from "@ide/web-core/ports";
import { beforeEach, expect, it, vi } from "vitest";
import { PiWorkspaceAgentActivity } from "./PiWorkspaceAgentActivity";

const state = vi.hoisted(() => ({
  controller: { accessories: { workspaceId: "a", changes: [{ path: "Main.java" }] } },
  produceReview: vi.fn(),
}));
vi.mock("./usePiWorkspaceAgentController", () => ({
  usePiWorkspaceAgentController: () => state.controller,
}));
vi.mock("@ide/ui", () => ({
  PiWorkspaceAgentScreen: ({ reviews }: { reviews?: ReadonlyMap<string, unknown> }) => (
    <output data-testid="reviews">{JSON.stringify(reviews ? [...reviews] : [])}</output>
  ),
}));
const workspace: WorkspaceInfo = { id: "a", rootPath: "/workspace/a", name: "A" };
const port = {} as PiWorkspaceAgentPort;
const createChangesReview = () => ({ produceReview: state.produceReview });
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  state.produceReview.mockReset();
  state.controller.accessories = { workspaceId: "a", changes: [{ path: "Main.java" }] };
});

it("retires pending review work when the same workspace is reopened", async () => {
  const old = deferred(),
    fresh = deferred();
  state.produceReview.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const view = render(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      workspaceGeneration={1}
      createChangesReview={createChangesReview}
    />,
  );
  await waitFor(() => expect(state.produceReview).toHaveBeenCalledTimes(1));
  view.rerender(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      workspaceGeneration={2}
      createChangesReview={createChangesReview}
    />,
  );
  await waitFor(() => expect(state.produceReview).toHaveBeenCalledTimes(2));
  await act(async () => old.resolve({ kind: "unavailable", reason: "old generation" }));
  expect(screen.getByTestId("reviews").textContent).not.toContain("old generation");
  await act(async () => fresh.resolve({ kind: "unavailable", reason: "fresh generation" }));
  expect(screen.getByTestId("reviews").textContent).toContain("fresh generation");
});

it("creates the review provider for the selected root on each workspace generation", async () => {
  state.produceReview.mockResolvedValue({ kind: "unavailable", reason: "not a Git repository" });
  const factory = vi.fn(createChangesReview);
  const view = render(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      workspaceGeneration={1}
      createChangesReview={factory}
    />,
  );
  await waitFor(() => expect(state.produceReview).toHaveBeenCalledWith("Main.java"));
  expect(factory).toHaveBeenCalledWith("/workspace/a");
  view.rerender(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      workspaceGeneration={2}
      createChangesReview={factory}
    />,
  );
  expect(factory).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(state.produceReview).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByTestId("reviews").textContent).toContain("not a Git repository"));
});

it("does not query stale accessories from another workspace", async () => {
  state.produceReview.mockResolvedValue({ kind: "unavailable", reason: "wrong workspace" });
  render(
    <PiWorkspaceAgentActivity
      port={port}
      createChangesReview={createChangesReview}
      workspace={{ ...workspace, id: "b", rootPath: "/workspace/b" }}
    />,
  );
  await act(async () => {});
  expect(state.produceReview).not.toHaveBeenCalled();
});

it("does not query Git without a selected workspace", async () => {
  state.produceReview.mockResolvedValue({ kind: "unavailable", reason: "no workspace" });
  render(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={null}
      createChangesReview={createChangesReview}
    />,
  );
  await act(async () => {});
  expect(state.produceReview).not.toHaveBeenCalled();
});

it("retires reviews when the review provider changes", async () => {
  const pending = deferred();
  state.produceReview.mockResolvedValueOnce({ kind: "unavailable", reason: "old provider" });
  const replacement = vi.fn().mockReturnValue(pending.promise);
  const nextProvider = () => ({ produceReview: replacement });
  const view = render(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      createChangesReview={createChangesReview}
    />,
  );
  await waitFor(() => expect(screen.getByTestId("reviews").textContent).toContain("old provider"));
  view.rerender(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      createChangesReview={nextProvider}
    />,
  );
  expect(screen.getByTestId("reviews").textContent).not.toContain("old provider");
  await act(async () => pending.resolve({ kind: "unavailable", reason: "new provider" }));
  expect(screen.getByTestId("reviews").textContent).toContain("new provider");
});

it("ignores a pending review from a replaced provider", async () => {
  const pending = deferred();
  state.produceReview.mockReturnValue(pending.promise);
  const replacement = vi.fn().mockResolvedValue({ kind: "unavailable", reason: "current" });
  const nextProvider = () => ({ produceReview: replacement });
  const view = render(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      createChangesReview={createChangesReview}
    />,
  );
  view.rerender(
    <PiWorkspaceAgentActivity
      port={port}
      workspace={workspace}
      createChangesReview={nextProvider}
    />,
  );
  await waitFor(() => expect(screen.getByTestId("reviews").textContent).toContain("current"));
  await act(async () => pending.resolve({ kind: "unavailable", reason: "obsolete" }));
  expect(screen.getByTestId("reviews").textContent).not.toContain("obsolete");
});
