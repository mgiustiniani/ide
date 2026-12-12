import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { KeyValueDatabasePort } from "@ide/web-core/ports";
import { LocalKeyBrowser } from "./LocalKeyBrowser";

afterEach(cleanup);

it("requires consent, displays binary keys, and retires the connection on workspace change", async () => {
  const port: KeyValueDatabasePort = {
    open: vi.fn(async ({ workspaceId, generation, sessionId, requestId }) => ({ workspaceId, generation, sessionId, requestId })),
    scan: vi.fn(async (scope) => ({ ...scope, keysBase64: ["aGVsbG8=", "AP94", "77u/YQ=="], done: true })),
    inspect: vi.fn(async (scope, keyBase64) => ({ ...scope, keyBase64, keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "AP94" })),
    close: vi.fn(async () => {}),
  };
  const view = render(<LocalKeyBrowser port={port} workspaceId="first" generation={1} workspaceSwitching={false} />);
  expect((screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Trust this local read-only connection"));
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(port.open).toHaveBeenCalledOnce());
  await waitFor(() => expect((screen.getByRole("button", { name: "Browse keys" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Browse keys" }));
  expect(await screen.findByText("hello")).toBeTruthy();
  expect(screen.getByText("hex: 00ff78")).toBeTruthy();
  expect(screen.getByText("hex: efbbbf61")).toBeTruthy();
  expect(screen.getByText(/Keys can repeat/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "hello" }));
  expect(await screen.findByText("Type when read: string")).toBeTruthy();
  expect(screen.getByText("No expiration when expiry was read.")).toBeTruthy();
  expect(screen.getByText("Key bytes (hex): 68656c6c6f")).toBeTruthy();
  expect(screen.getByLabelText("Key details").textContent).toContain("hex: 00ff78");
  view.rerender(<LocalKeyBrowser port={port} workspaceId="second" generation={2} workspaceSwitching={false} />);
  expect(screen.queryByText("hello")).toBeNull();
  expect(screen.queryByLabelText("Key details")).toBeNull();
  expect((screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(port.close).toHaveBeenCalledOnce());
});
