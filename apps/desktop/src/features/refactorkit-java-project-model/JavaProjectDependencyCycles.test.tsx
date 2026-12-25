import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { JavaProjectDependencyCyclesResult } from "@ide/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { JavaProjectDependencyCycles } from "./JavaProjectDependencyCycles";

const authority = {
  workspaceId: "workspace", generation: 1, requestId: "inspection",
  projectPath: ".", providerId: "maven-effective-v1",
  contextSchemaVersion: "java-project-context-v2", contextHash: "a".repeat(64), snapshotHash: "b".repeat(64),
  schemaVersion: 1, dependencyScope: "main-compile",
} as const;

afterEach(cleanup);

it("waits for the inspected request to finish cancelling before a new inspection", async () => {
  let settle!: (result: JavaProjectDependencyCyclesResult) => void;
  const inspect = vi.fn((_providerId: string, _signal?: AbortSignal) =>
    new Promise<JavaProjectDependencyCyclesResult>(resolve => { settle = resolve; }));
  render(<JavaProjectDependencyCycles providerId={authority.providerId} disabled={false} cancellable inspect={inspect} />);
  const start = screen.getByRole<HTMLButtonElement>("button", { name: "Inspect dependency cycles" });
  fireEvent.click(start);
  const first = inspect.mock.calls[0][1]!;
  fireEvent.click(screen.getByRole("button", { name: "Cancel inspection" }));
  expect(first.aborted).toBe(true);
  expect(start.disabled).toBe(true);
  expect(inspect).toHaveBeenCalledTimes(1);
  await act(async () => settle({ ...authority, status: "cancelled" }));
  expect(screen.getByText("Dependency-cycle inspection cancelled.")).toBeTruthy();
  fireEvent.click(start);
  expect(inspect.mock.calls[1][1]?.aborted).toBe(false);
  await act(async () => settle({ ...authority, status: "ready", cyclicModuleGroups: [] }));
  expect(screen.getByText(/No cycles in the recorded main compile/)).toBeTruthy();
});

it("discards a successful reply that arrives after cancellation was requested", async () => {
  let settle!: (result: JavaProjectDependencyCyclesResult) => void;
  const inspect = vi.fn(() => new Promise<JavaProjectDependencyCyclesResult>(resolve => { settle = resolve; }));
  render(<JavaProjectDependencyCycles providerId={authority.providerId} disabled={false} cancellable inspect={inspect} />);
  fireEvent.click(screen.getByRole("button", { name: "Inspect dependency cycles" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel inspection" }));
  await act(async () => settle({ ...authority, status: "ready", cyclicModuleGroups: [[":api"]] }));
  expect(screen.queryByText(":api")).toBeNull();
  expect(screen.getByText("The inspection result was discarded.")).toBeTruthy();
  expect(screen.queryByText("Dependency-cycle inspection cancelled.")).toBeNull();
});

it("does not offer cancellation for an older runtime and discards a reply after unmount", async () => {
  let settle!: (result: JavaProjectDependencyCyclesResult) => void;
  const inspect = vi.fn(() => new Promise<JavaProjectDependencyCyclesResult>(resolve => { settle = resolve; }));
  const view = render(<JavaProjectDependencyCycles providerId={authority.providerId} disabled={false}
    cancellable={false} inspect={inspect} />);
  fireEvent.click(screen.getByRole("button", { name: "Inspect dependency cycles" }));
  expect(screen.queryByRole("button", { name: "Cancel inspection" })).toBeNull();
  view.unmount();
  await act(async () => settle({ ...authority, status: "ready", cyclicModuleGroups: [[":api"]] }));
  expect(screen.queryByText(":api")).toBeNull();
});
