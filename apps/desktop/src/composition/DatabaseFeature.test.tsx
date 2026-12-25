import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseFeature, createDatabaseTransitionGuard } from "./DatabaseFeature";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const nativeInvoke = vi.mocked(invoke);

vi.mock("../features/java-database/JavaDatabaseFeature", () => ({
  JavaDatabaseFeature: ({ workspaceId, generation, jdkHome, workspaceSwitching, onTransitionBlockReason }: {
    workspaceId: string | null; generation: number; jdkHome: string; workspaceSwitching: boolean;
    onTransitionBlockReason: (reason: string | null) => void;
  }) => <section aria-label="JDBC contribution">
    <span>{`${workspaceId}:${generation}:${jdkHome}:${workspaceSwitching}`}</span>
    <button onClick={() => onTransitionBlockReason("Transaction pending")}>Begin transaction</button>
    <button onClick={() => onTransitionBlockReason(null)}>Finish transaction</button>
  </section>,
}));

vi.mock("../features/database/LocalKeyBrowser", () => ({
  LocalKeyBrowser: ({ workspaceId, generation, workspaceSwitching }: {
    workspaceId: string | null; generation: number; workspaceSwitching: boolean;
  }) => <section aria-label="Key contribution">{`${workspaceId}:${generation}:${workspaceSwitching}`}</section>,
}));

afterEach(() => {
  cleanup();
  nativeInvoke.mockReset();
});

it("keeps database contributions and the transaction guard scoped across provider and workspace changes", () => {
  const guard = createDatabaseTransitionGuard();
  const view = render(<DatabaseFeature workspaceId="first" generation={1} jdkHome="jdk" workspaceSwitching={false} guard={guard} />);
  expect(screen.getByText("first:1:jdk:false")).toBeTruthy();
  expect(screen.queryByLabelText("Key contribution")).toBeNull();
  expect(screen.queryByRole("option", { name: "MongoDB (local)" })).toBeNull();
  fireEvent.click(screen.getByText("Begin transaction"));
  fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "local-key-value" } });
  expect(screen.getByText("first:1:false")).toBeTruthy();
  expect(guard.reason()).toBe("Transaction pending");
  view.rerender(<DatabaseFeature workspaceId="second" generation={2} jdkHome="next-jdk" workspaceSwitching guard={guard} />);
  expect(screen.getByText("second:2:true")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "jdbc" } });
  expect(screen.getByText("second:2:next-jdk:true")).toBeTruthy();
  fireEvent.click(screen.getByText("Finish transaction"));
  expect(guard.reason()).toBeNull();
});

it("offers metadata browsing only after native discovery and sends captured workspace authority", async () => {
  const handle = "1234567890abcdef1234567890abcdef";
  nativeInvoke.mockResolvedValueOnce(true).mockResolvedValueOnce(handle).mockResolvedValueOnce(["db_fixture"]);
  render(<DatabaseFeature workspaceId="one" generation={3} authorityRevision={59}
    jdkHome="" workspaceSwitching={false} guard={createDatabaseTransitionGuard()} />);
  await screen.findByRole("option", { name: "MongoDB (local)" });
  fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "local-mongodb" } });
  const browser = within(screen.getByRole("region", { name: "Local MongoDB browser" }));
  expect(nativeInvoke.mock.calls.map(([command]) => command)).toEqual(["local_mongodb_metadata_available"]);
  fireEvent.click(browser.getByRole("checkbox", { name: "Trust this local read-only request" }));
  fireEvent.click(browser.getByRole("button", { name: "List databases" }));
  expect(await browser.findByText("db_fixture")).toBeTruthy();
  expect(nativeInvoke).toHaveBeenNthCalledWith(2, "prepare_local_mongodb_metadata", {
    request: expect.objectContaining({ workspaceId: "one", generation: 3, authorityRevision: 59, trusted: true, port: 27017 }),
  });
  expect(nativeInvoke).toHaveBeenNthCalledWith(3, "list_local_mongodb_metadata", { handle, documentId: expect.any(String) });
  fireEvent(window, new Event("pagehide"));
  expect(browser.queryByText("db_fixture")).toBeNull();
});
