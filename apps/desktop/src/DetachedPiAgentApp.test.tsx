import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DetachedAgentNavigationPort, PiWorkspaceAgentPort } from "@ide/web-core/ports";
import { expect, it, vi } from "vitest";
import { DetachedPiAgentApp } from "./DetachedPiAgentApp";

vi.mock("./features/pi-workspace-agent/PiWorkspaceAgentActivity", () => ({
  PiWorkspaceAgentActivity: ({
    onOpenRange,
  }: {
    onOpenRange?: (path: string, start: number, end: number) => void;
  }) => (
    <button disabled={!onOpenRange} onClick={() => onOpenRange?.("src/Main.java", 3, 4)}>
      Open range
    </button>
  ),
}));

it("reports a blocked workspace change in the detached window", async () => {
  const port = {
    getDetachedBinding: vi.fn().mockResolvedValue({ workspaceId: "a", workspaceName: "A" }),
  } as unknown as PiWorkspaceAgentPort;
  const navigation = {
    request: vi.fn().mockResolvedValue("blocked"),
  } as unknown as DetachedAgentNavigationPort;
  render(<DetachedPiAgentApp port={port} navigation={navigation} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open range" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Save modified files");
  expect(navigation.request).toHaveBeenCalledWith({
    workspaceId: "a",
    path: "src/Main.java",
    startLine: 3,
    endLine: 4,
  });
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Open range" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
});

it("keeps one request in flight and clears the progress message after opening", async () => {
  const port = {
    getDetachedBinding: vi.fn().mockResolvedValue({ workspaceId: "a", workspaceName: "A" }),
  } as unknown as PiWorkspaceAgentPort;
  let resolve!: (value: "opened") => void;
  const request = vi.fn(
    () =>
      new Promise<"opened">((done) => {
        resolve = done;
      }),
  );
  const navigation = { request } as unknown as DetachedAgentNavigationPort;
  render(<DetachedPiAgentApp port={port} navigation={navigation} />);
  const button = await screen.findByRole("button", { name: "Open range" });
  fireEvent.click(button);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("Opening range");
  resolve("opened");
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
