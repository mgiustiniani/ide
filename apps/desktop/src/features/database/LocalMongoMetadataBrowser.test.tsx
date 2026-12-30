import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MongoMetadataPort } from "@ide/web-core/ports";
import { LocalMongoMetadataBrowser } from "./LocalMongoMetadataBrowser";

const handle = "1234567890abcdef1234567890abcdef";
function port(): MongoMetadataPort {
  return {
    prepare: vi.fn(async (request) => ({ ...request, handle })),
    execute: vi.fn(async (authorization) => ({ ...authorization, names: ["admin", "dati"] })),
    cancel: vi.fn(async () => true),
    retryCleanup: vi.fn(async () => "settled" as const),
  };
}
afterEach(cleanup);

it("keeps the unavailable provider honest without issuing requests", () => {
  const provider = port();
  render(<LocalMongoMetadataBrowser port={provider} available={false} workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  expect(screen.getByText("MongoDB browsing is unavailable in this build.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "List databases" })).toBeNull();
  expect(provider.prepare).not.toHaveBeenCalled();
});

it("requires consent and renders bounded database names as text", async () => {
  const provider = port();
  render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  const list = screen.getByRole("button", { name: "List databases" }) as HTMLButtonElement;
  expect(list.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Trust this local read-only request" }));
  expect(list.disabled).toBe(false);
  fireEvent.click(list);
  expect(await screen.findByRole("list", { name: "MongoDB databases" })).toBeTruthy();
  expect(screen.getByText("admin")).toBeTruthy();
  expect(provider.prepare).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "one", generation: 1, port: 27017, trusted: true }));
  fireEvent.change(screen.getByLabelText("Local MongoDB port"), { target: { value: "27018" } });
  expect(screen.queryByText("admin")).toBeNull();
});

it("hides results and revokes consent when the workspace changes", async () => {
  const provider = port();
  const view = render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Trust this local read-only request" }));
  fireEvent.click(screen.getByRole("button", { name: "List databases" }));
  expect(await screen.findByText("admin")).toBeTruthy();
  view.rerender(<LocalMongoMetadataBrowser port={provider} available workspaceId="two" generation={2} authorityRevision={8} workspaceSwitching={false} />);
  await waitFor(() => expect(screen.queryByText("admin")).toBeNull());
  expect((screen.getByRole("checkbox", { name: "Trust this local read-only request" }) as HTMLInputElement).checked).toBe(false);
});

it("requires collection consent and renders canonical sample data as literal text", async () => {
  const provider = port();
  vi.mocked(provider.execute).mockImplementation(async (authorization) =>
    authorization.collection
      ? { ...authorization, documents: ['{"tag":"<img src=x>","direction":"\u202e"}'], hasMore: false }
      : { ...authorization, names: authorization.database ? ["records"] : ["local"] });
  render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  const consent = screen.getByRole<HTMLInputElement>("checkbox", { name: "Trust this local read-only request" });
  fireEvent.click(consent);
  fireEvent.click(screen.getByRole("button", { name: "List databases" }));
  fireEvent.click(await screen.findByRole("button", { name: "Browse collections in local" }));
  fireEvent.click(consent);
  fireEvent.click(screen.getByRole("button", { name: "List collections" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sample documents in records" }));
  const load = screen.getByRole<HTMLButtonElement>("button", { name: "Load document sample" });
  expect(consent.checked).toBe(false);
  expect(load.disabled).toBe(true);
  fireEvent.click(consent);
  fireEvent.click(load);
  const sample = await screen.findByRole("list", { name: "MongoDB documents" });
  expect(sample.textContent).toContain("<img src=x>");
  expect(sample.textContent).toContain("\\u202e");
  expect(sample.querySelector("img")).toBeNull();
  expect(provider.prepare).toHaveBeenLastCalledWith(expect.objectContaining({ database: "local", collection: "records", port: 27017 }));
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  expect(screen.queryByRole("list", { name: "MongoDB documents" })).toBeNull();
  expect(consent.checked).toBe(false);
});

it("makes invisible directional characters distinguishable in database names", async () => {
  const provider = port();
  vi.mocked(provider.execute).mockImplementationOnce(async (authorization) => ({ ...authorization, names: ["\u202edb", "\\u{202e}db"] }));
  render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Trust this local read-only request" }));
  fireEvent.click(screen.getByRole("button", { name: "List databases" }));
  expect(await screen.findAllByText(/\\u\{202e\}db/u)).toHaveLength(2);
  expect(screen.getByText("Contains non-printing characters")).toBeTruthy();
});

it("re-authorizes index inspection and presents compound keys in provider order", async () => {
  const provider = port();
  vi.mocked(provider.execute).mockImplementation(async authorization => authorization.operation === "listIndexes"
    ? { ...authorization, indexes: [{ name: "ordered", options: '{"hidden":true}',
      keys: [{ field: "zeta", kind: 1 }, { field: "alpha", kind: -1 }] }] }
    : { ...authorization, names: authorization.database ? ["records"] : ["local"] });
  render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  const consent = screen.getByRole<HTMLInputElement>("checkbox", { name: "Trust this local read-only request" });
  fireEvent.click(consent);
  fireEvent.click(screen.getByRole("button", { name: "List databases" }));
  fireEvent.click(await screen.findByRole("button", { name: "Browse collections in local" }));
  fireEvent.click(consent);
  fireEvent.click(screen.getByRole("button", { name: "List collections" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sample documents in records" }));
  fireEvent.click(consent);
  const operation = screen.getByRole("combobox", { name: "Collection operation" });
  fireEvent.change(operation, { target: { value: "indexes" } });
  expect(consent.checked).toBe(false);
  expect(provider.prepare).toHaveBeenCalledTimes(2);
  fireEvent.click(consent);
  fireEvent.click(screen.getByRole("button", { name: "List indexes" }));
  const entries = await screen.findByRole("list", { name: "Index keys" });
  expect([...entries.querySelectorAll("code")].map(key => key.textContent)).toEqual(["zeta", "alpha"]);
  expect(provider.prepare).toHaveBeenLastCalledWith(expect.objectContaining({
    database: "local", collection: "records", operation: "listIndexes",
  }));
  fireEvent.change(operation, { target: { value: "sample" } });
  expect(consent.checked).toBe(false);
  expect(screen.queryByRole("region", { name: "MongoDB indexes" })).toBeNull();
});

it("keeps browsing blocked until uncertain cleanup is checked", async () => {
  const provider = port();
  vi.mocked(provider.execute).mockRejectedValueOnce(new Error("connection lost"));
  vi.mocked(provider.cancel).mockRejectedValueOnce(new Error("cleanup not confirmed"));
  render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Trust this local read-only request" }));
  fireEvent.click(screen.getByRole("button", { name: "List databases" }));
  const checkCleanup = await screen.findByRole("button", { name: "Check cleanup" });
  expect((screen.getByRole("button", { name: "List databases" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(checkCleanup);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Check cleanup" })).toBeNull());
  expect(provider.cancel).toHaveBeenCalledTimes(2);
  expect(provider.retryCleanup).toHaveBeenCalledTimes(1);
});

it("composes and validates multi-stage MongoDB aggregation pipelines without executing mutations", () => {
  const provider = port();
  render(<LocalMongoMetadataBrowser port={provider} available workspaceId="one" generation={1} authorityRevision={7} workspaceSwitching={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Aggregation Pipeline Builder" }));
  expect(screen.getByRole("region", { name: "MongoDB visual aggregation pipeline builder" })).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Aggregation target collection"), {
    target: { value: "orders" },
  });
  fireEvent.click(screen.getByRole("button", { name: "+ Add Stage" }));
  fireEvent.change(screen.getByLabelText("Stage 3 operator"), {
    target: { value: "$group" },
  });

  const preview = screen.getByLabelText("Generated MongoDB aggregation query");
  expect(preview.textContent).toContain('db.getCollection("orders").aggregate(');
  expect(preview.textContent).toContain('"$group"');

  fireEvent.change(screen.getByLabelText("Stage 1 expression"), {
    target: { value: "{bad json" },
  });
  expect(screen.getByRole("alert").textContent).toContain("not valid JSON");
  expect(provider.prepare).not.toHaveBeenCalled();
});
